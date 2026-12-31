// M6: menu items per brand, their recipes (versioned), sub-recipes, and Petpooja names not yet matched to a menu item.
import { useMemo, useState } from "react";
import { useMasters } from "../data";
import { businessDate, go, nm, q, rpc, rs, sb, toPaise, useLang, useLoad, useT, type Row } from "../lib";
import { Btn, Chip, Err, Field, ItemPicker, Loading, NumIn, Page, Select, Sheet, Table, Tabs, TextIn, toast, Icon } from "../ui";

export default function Menu({ tab = "items" }: { tab?: string }) {
  const t = useT();
  return (
    <Page title={t("Menu & recipes")} back="">
      <Tabs value={tab} onChange={(x) => go(`menu/${x}`)} tabs={[{ id: "items", label: t("Menu items") }, { id: "sub", label: t("Sub-recipes") }, { id: "unmapped", label: t("Unmatched sales") }]} />
      {tab === "items" && <Items />}
      {tab === "sub" && <Subs />}
      {tab === "unmapped" && <Unmapped />}
    </Page>
  );
}

function Items() {
  const t = useT();
  const m = useMasters();
  const [brand, setBrand] = useState(m.brands[0]?.id ?? "");
  const [s, setS] = useState("");
  const [recipeFor, setRecipeFor] = useState<Row | null>(null);
  const [add, setAdd] = useState(false);
  const { data, error, reload } = useLoad(async () => ({
    items: await q<Row[]>(sb.from("menu_items").select("*").eq("brand_id", brand).order("name")),
    costs: await rpc<Row[]>("recipe_costs", { p_brand: brand }),
  }), [brand]);
  const cost = new Map((data?.costs ?? []).map((r) => [r.menu_item_id, r]));
  const pctOf = (r: Row) => { const c = cost.get(r.id); return c?.cost_p && Number(r.selling_price_p) ? ` · ${Math.round((Number(c.cost_p) / Number(r.selling_price_p)) * 100)}%` : ""; };
  const rows = (data?.items ?? []).filter((x) => !s || x.name.toLowerCase().includes(s.toLowerCase()));
  return (
    <>
      <div className="filters">
        <Select value={brand} onChange={setBrand} options={m.brands.map((b) => ({ value: b.id, label: b.name }))} label={t("Brand")} />
        <TextIn type="search" placeholder={t("Find")} value={s} onValue={setS} aria-label={t("Find")} />
        <Btn small kind="primary" onClick={() => setAdd(true)}><Icon name="add" size={20} /> {t("Menu item")}</Btn>
      </div>
      <Err error={error} />
      {!data ? <Loading /> : (
        <>
          <p className="muted">{cost.size} / {data.items.length} {t("items have a recipe. Slippage is measured only for ingredients of items with a recipe.")}</p>
          <Table rows={rows} onRow={setRecipeFor} empty={t("No menu items yet. Add them, or map names from Unmatched sales once Petpooja is sending.")} cols={[
            { k: "name", h: t("Item") },
            { k: "id", p: "chip", h: t("Recipe"), f: (v) => { const c = cost.get(v); return !c ? <Chip tone="wait">{t("none")}</Chip> : isCheck(c.note) ? <Chip tone="wait">{t("check")}</Chip> : <Chip tone="ok">✓</Chip>; } },
            { k: "selling_price_p", p: "amount", h: t("Price"), cls: "n", f: (v) => (v == null ? "—" : rs(v)) },
            { k: "cost", h: t("Costs"), cls: "n", f: (_v, r) => { const c = cost.get(r.id); return !c ? "—" : <>{rs(c.cost_p)}{pctOf(r)}{c.unpriced.length > 0 && <><br /><small className="bad">{c.unpriced.length} {t("without a price")}</small></>}</>; } },
            { k: "petpooja_item_id", p: "hide", h: "Petpooja id" },
          ]} />
          <p className="muted small">{t("Costs: today’s purchase prices for the raw material in one sale, and its share of the menu price. “Check” means the recipe has a question to answer: open it.")}</p>
        </>
      )}
      {add && <AddMenuItem brand={brand} onClose={() => setAdd(false)} onDone={() => { setAdd(false); reload(); }} />}
      {recipeFor && <RecipeEditor menuItem={recipeFor} onClose={() => setRecipeFor(null)} onDone={() => { setRecipeFor(null); reload(); }} />}
    </>
  );
}

function AddMenuItem({ brand, name: n0 = "", ppId = "", onClose, onDone }: { brand: string; name?: string; ppId?: string; onClose: () => void; onDone: (id: string) => void }) {
  const t = useT();
  const [name, setName] = useState(n0);
  const [pp, setPp] = useState(ppId);
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");
  const save = async () => {
    try {
      const r = await q<Row>(sb.from("menu_items").insert({ brand_id: brand, name: name.trim(), petpooja_item_id: pp || null, selling_price_p: toPaise(price) }).select("id").single());
      toast(t("Added")); onDone(r.id);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={t("Menu item")} onClose={onClose} footer={<Btn kind="primary" className="block" disabled={!name.trim()} onClick={save}>{t("Add")}</Btn>}>
      <Field label={t("Name as on the menu")}><TextIn value={name} onValue={setName} autoFocus /></Field>
      <Field label={t("Petpooja item id (optional)")}><TextIn value={pp} onValue={setPp} /></Field>
      <Field label={t("Selling price ₹ (optional)")}><NumIn value={price} onChange={setPrice} /></Field>
      <Err error={error} />
    </Sheet>
  );
}

const isCheck = (note: unknown) => String(note ?? "").startsWith("Check");

type RL = { item_id?: string; sub_recipe_id?: string; qty: string };
/** Kitchens weigh in grams: show kg and l as g and ml, and a packet or bottle by its weight when that is known. */
type Per = { unit: string; base: number };      // base units in one shown unit
const perOf = (baseUnit: string, conv?: Row[]): Per => {
  if (baseUnit === "kg") return { unit: "g", base: 0.001 };
  if (baseUnit === "l") return { unit: "ml", base: 0.001 };
  const c = conv?.find((x) => x.unit === "g") ?? conv?.find((x) => x.unit === "ml");
  return c ? { unit: c.unit, base: Number(c.factor) } : { unit: baseUnit, base: 1 };
};
const tidy = (n: number) => Number(n.toPrecision(6));

function RecipeEditor({ menuItem, subRecipe, onClose, onDone }: { menuItem?: Row; subRecipe?: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const lang = useLang();
  const m = useMasters();
  const { data } = useLoad(async () => {
    const col = menuItem ? "menu_item_id" : "sub_recipe_id";
    const id = (menuItem ?? subRecipe)!.id;
    const r = await q<Row[]>(sb.from("recipes").select("id, version, valid_from, note, recipe_lines(item_id, sub_recipe_id, qty_base)").eq(col, id).order("valid_from", { ascending: false }).order("version", { ascending: false }).limit(1));
    const subs = await q<Row[]>(sb.from("sub_recipes").select("*").order("name"));
    const conv = await q<Row[]>(sb.from("unit_conversions").select("item_id, unit, factor").in("unit", ["g", "ml"]));
    const byItem = new Map<string, Row[]>();
    for (const c of conv) byItem.set(c.item_id, [...(byItem.get(c.item_id) ?? []), c]);
    return { current: r[0] ?? null, subs, byItem };
  }, [menuItem?.id, subRecipe?.id]);
  const [lines, setLines] = useState<RL[] | null>(null);
  const [from, setFrom] = useState(businessDate());
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  if (!data) return <Sheet title={t("Recipe")} onClose={onClose}><Loading /></Sheet>;
  const subById = new Map(data.subs.map((s) => [s.id, s]));
  const per = (l: { item_id?: string | null; sub_recipe_id?: string | null }) =>
    l.item_id ? perOf(m.byId.get(l.item_id)?.base_unit ?? "", data.byItem.get(l.item_id)) : perOf(subById.get(l.sub_recipe_id!)?.yield_unit ?? "");
  const ls: RL[] = lines ?? (data.current?.recipe_lines ?? []).map((l: Row) => ({ item_id: l.item_id ?? undefined, sub_recipe_id: l.sub_recipe_id ?? undefined, qty: String(tidy(Number(l.qty_base) / per(l as RL).base)) }));
  const save = async () => {
    try {
      await rpc("save_recipe", { p_menu_item: menuItem?.id ?? null, p_sub_recipe: subRecipe?.id ?? null, p_from: from, p_note: note || null,
        p_lines: ls.filter((l) => Number(l.qty) > 0).map((l) => ({ item_id: l.item_id ?? null, sub_recipe_id: l.sub_recipe_id ?? null, qty_base: Number((Number(l.qty) * per(l).base).toPrecision(12)) })) });
      toast(t("Recipe saved")); onDone();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Sheet title={`${t("Recipe")}: ${(menuItem ?? subRecipe)!.name}`} onClose={onClose}
           footer={<Btn kind="primary" className="block" disabled={!ls.length} onClick={save}>{t("Save as new version")}</Btn>}>
      <p className="muted">{menuItem ? t("Raw material for ONE sale.") : `${t("For one batch of")} ${Number(subRecipe!.yield_qty)} ${subRecipe!.yield_unit}.`}
        {data.current && ` ${t("Current: version")} ${data.current.version} ${t("from")} ${data.current.valid_from}.`}</p>
      {data.current?.note && (isCheck(data.current.note) ? <p className="note-check"><Icon name="help" size={20} /> <span>{data.current.note}</span></p> : <p className="muted small">{data.current.note}</p>)}
      <ul className="lines">
        {ls.map((l, i) => {
          const it = l.item_id ? m.byId.get(l.item_id) : null;
          const sub = l.sub_recipe_id ? subById.get(l.sub_recipe_id) : null;
          return (
            <li key={i} className="recipe-line">
              <span>{it ? nm(lang, it) : <>↳ {sub?.name}</>}</span>
              <NumIn value={l.qty} onChange={(v) => setLines(ls.map((x, j) => (j === i ? { ...x, qty: v } : x)))} suffix={per(l).unit} label={it?.name ?? sub?.name} />
              <button type="button" className="link bad" onClick={() => setLines(ls.filter((_, j) => j !== i))} aria-label={t("Remove")}><Icon name="close" size={20} /></button>
            </li>
          );
        })}
      </ul>
      <ItemPicker items={m.items} placeholder={t("Add an ingredient…")} onPick={(it) => setLines([...ls, { item_id: it.id, qty: "" }])} />
      {data.subs.length > 0 && (
        <Field label={t("Or a sub-recipe")}><Select value="" onChange={(v) => v && setLines([...ls, { sub_recipe_id: v, qty: "" }])} placeholder="—" options={data.subs.filter((s) => s.id !== subRecipe?.id).map((s) => ({ value: s.id, label: s.name }))} /></Field>
      )}
      <Field label={t("Valid from")}><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field label={t("Note")} hint={isCheck(data.current?.note) ? t("Saving a new version clears the question above.") : undefined}><TextIn value={note} onValue={setNote} /></Field>
      <Err error={error} />
    </Sheet>
  );
}

function Subs() {
  const t = useT();
  const [edit, setEdit] = useState<Row | null>(null);
  const [name, setName] = useState("");
  const [yieldQ, setYield] = useState("1");
  const [unit, setUnit] = useState("l");
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("sub_recipes").select("*").order("name")), []);
  const add = async () => {
    try { await q(sb.from("sub_recipes").insert({ name: name.trim(), yield_qty: Number(yieldQ), yield_unit: unit }).select()); setName(""); reload(); }
    catch (e) { toast((e as Error).message, "bad"); }
  };
  return (
    <>
      <p className="muted">{t("Decoction, gravies, batters: made in batches and used in many menu items.")}</p>
      <div className="filters">
        <TextIn placeholder={t("New sub-recipe name")} value={name} onValue={setName} aria-label={t("Name")} />
        <NumIn value={yieldQ} onChange={setYield} label={t("Batch yields")} />
        <Select value={unit} onChange={setUnit} options={["l", "kg", "pcs"].map((u) => ({ value: u, label: u }))} label={t("Unit")} />
        <Btn small kind="primary" disabled={!name.trim()} onClick={add}><Icon name="add" size={20} /></Btn>
      </div>
      <Err error={error} />
      {!data ? <Loading /> : <Table rows={data} onRow={setEdit} empty={t("None yet.")} cols={[{ k: "name", h: t("Name") }, { k: "yield_qty", p: "amount", h: t("Batch"), cls: "n", f: (v, r) => `${Number(v)} ${r.yield_unit}` }]} />}
      {edit && <RecipeEditor subRecipe={edit} onClose={() => setEdit(null)} onDone={() => setEdit(null)} />}
    </>
  );
}

function Unmapped() {
  const t = useT();
  const m = useMasters();
  const [pick, setPick] = useState<Row | null>(null);
  const { data, error, reload } = useLoad(() => q<Row[]>(sb.from("sales_lines").select("name, petpooja_item_id, qty, total_p, sales_orders!inner(location_id, business_date)")
    .is("menu_item_id", null).order("name").limit(5000)), []);
  const groups = useMemo(() => {
    const g = new Map<string, Row>();
    for (const l of data ?? []) {
      const brand = m.byId.get(l.sales_orders.location_id)?.brand_id ?? "";
      const k = `${brand}|${l.name}`;
      const x = g.get(k) ?? { brand, name: l.name, pp: l.petpooja_item_id, qty: 0, total_p: 0, lines: 0 };
      x.qty += Number(l.qty); x.total_p += Number(l.total_p); x.lines += 1;
      g.set(k, x);
    }
    return [...g.values()].sort((a, b) => b.total_p - a.total_p);
  }, [data, m.byId]);
  if (error) return <Err error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <p className="muted">{t("Names Petpooja sent that do not match a menu item yet. Match each once; past and future sales then count against its recipe.")}</p>
      <Table rows={groups} onRow={setPick} empty={t("Every sale is matched.")} cols={[
        { k: "name", h: t("Name in Petpooja") }, { k: "brand", p: "bare", h: t("Brand"), f: (v) => m.byId.get(String(v))?.name ?? "?" },
        { k: "qty", h: t("Sold"), cls: "n" }, { k: "total_p", p: "amount", h: t("Value"), cls: "n", f: (v) => rs(v) },
      ]} />
      {pick && <MapName row={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); reload(); }} />}
    </>
  );
}

function MapName({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const { data } = useLoad(() => q<Row[]>(sb.from("menu_items").select("id, name").eq("brand_id", row.brand).order("name")), [row.brand]);
  const [target, setTarget] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const map = async (id: string) => {
    try { const n = await rpc<number>("map_sales_name", { p_menu_item: id, p_name: row.name, p_pp_id: row.pp ?? null }); toast(`${t("Matched")} · ${n}`); onDone(); }
    catch (e) { setError((e as Error).message); }
  };
  if (creating) return <AddMenuItem brand={row.brand} name={row.name} ppId={row.pp ?? ""} onClose={() => setCreating(false)} onDone={(id) => map(id)} />;
  return (
    <Sheet title={`“${row.name}”`} onClose={onClose} footer={<Btn kind="primary" className="block" disabled={!target} onClick={() => map(target)}>{t("Match")}</Btn>}>
      <Field label={t("Is the same as")}><Select value={target} onChange={setTarget} placeholder="—" options={(data ?? []).map((x) => ({ value: x.id, label: x.name }))} /></Field>
      <Btn className="block" onClick={() => setCreating(true)}><Icon name="add" size={20} /> {t("New menu item with this name")}</Btn>
      <Err error={error} />
    </Sheet>
  );
}
