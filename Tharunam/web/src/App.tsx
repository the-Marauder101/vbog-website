import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { actingRole, configured, go, LangCtx, LANGS, MeCtx, q, sb, seesAll, toLogin, useLang, useMe, useRoute, useT, type Lang, type Me, type Row } from "./lib";
import { index, loadMasters, MastersCtx, type Masters } from "./data";
import { Btn, Err, Icon, Loading, Toaster } from "./ui";
import { useOnline, useOutbox } from "./outbox";
import { canPrompt, isInstalled, isIos, onInstallChange, promptInstall } from "./pwa";
import { landsOnBoard, NavProvider } from "./nav";
import Home from "./screens/Home";
import Receive from "./screens/Receive";
import Incoming from "./screens/Incoming";
import Send from "./screens/Send";
import Wastage from "./screens/Wastage";
import Count from "./screens/Count";
import Claims from "./screens/Claims";
import Outbox from "./screens/Outbox";
import Board, { ItemPrices, Shop } from "./screens/Board";
import Cash from "./screens/Cash";
import Goods, { Note } from "./screens/Goods";
import Orders, { ShopOrder } from "./screens/Orders";
import Bills, { BillEdit } from "./screens/Bills";
import Money from "./screens/Money";
import Ledger from "./screens/Ledger";
import Reconcile from "./screens/Reconcile";
import Prices from "./screens/Prices";
import Menu from "./screens/Menu";
import Sales from "./screens/Sales";
import Reports from "./screens/Reports";
import Admin from "./screens/Admin";
import Staff from "./screens/Staff";
import Salaries from "./screens/Salaries";

const RECENT = "th-recent-logins";

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [lang, setLang] = useState<Lang>((localStorage.getItem("th-lang") as Lang) || "en");
  useEffect(() => {
    if (!configured) { setSession(null); return; }
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  const pickLang = (l: Lang) => { setLang(l); localStorage.setItem("th-lang", l); };

  let body;
  if (!configured) body = <NotConfigured />;
  else if (session === undefined) body = <Splash />;
  else if (!session) body = <SignIn lang={lang} setLang={pickLang} />;
  else body = <SignedIn session={session} setLang={pickLang} />;
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  return <LangCtx.Provider value={lang}>{body}<Toaster /></LangCtx.Provider>;
}

const Splash = () => <main className="page"><Loading /></main>;

function NotConfigured() {
  return (
    <main className="page narrow">
      <h1>Tharunam Ops</h1>
      <p>This copy is not connected to a database yet. Put the Supabase URL and anon key in <code>config.js</code> next to this page (see README, “Go live”).</p>
    </main>
  );
}

function LangSwitch({ setLang }: { setLang: (l: Lang) => void }) {
  const lang = useLang();
  return (
    <div className="lang" role="group" aria-label="Language">
      {LANGS.map((l) => <button key={l.id} type="button" lang={l.id} aria-pressed={lang === l.id} onClick={() => setLang(l.id)}>{l.label}</button>)}
    </div>
  );
}

function SignIn({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  const t = useT();
  const recent: string[] = JSON.parse(localStorage.getItem(RECENT) || "[]");
  const [login, setLogin] = useState(recent[0] ?? "");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true); setError("");
    const { error } = await sb.auth.signInWithPassword({ email: toLogin(login), password: pin });
    setBusy(false);
    if (error) { setError(t("Wrong login ID or PIN.", "लॉगिन या पिन गलत है।", "உள்நுழைவு அல்லது பின் தவறு.")); return; }
    const id = login.trim().toLowerCase();
    localStorage.setItem(RECENT, JSON.stringify([id, ...recent.filter((r) => r !== id)].slice(0, 6)));
  };
  return (
    <main className="signin">
      <div className="brand-mark" aria-hidden="true">த</div>
      <h1>Tharunam Ops</h1>
      <LangSwitch setLang={setLang} />
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="card">
        {recent.length > 1 && (
          <div className="recent" role="group" aria-label={t("Recent logins", "हाल के लॉगिन", "சமீபத்திய உள்நுழைவுகள்")}>
            {recent.map((r) => <button key={r} type="button" className={r === login ? "on" : ""} onClick={() => { setLogin(r); setPin(""); }}>{r}</button>)}
          </div>
        )}
        <label className="field"><span className="label">{t("Login ID", "लॉगिन आईडी", "உள்நுழைவு ஐடி")}</span>
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="username" required /></label>
        <label className="field"><span className="label">{t("PIN", "पिन", "பின்")}</span>
          <input value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode={login.includes("@") ? "text" : "numeric"}
                 autoComplete="current-password" required /></label>
        <Err error={error} />
        <Btn kind="primary" className="block" disabled={busy || !login || !pin} onClick={submit}>{busy ? "…" : t("Sign in", "लॉगिन करें", "உள்நுழை")}</Btn>
        <button type="submit" hidden />
      </form>
      <p className="muted small">{lang === "en" ? "Shared phone? Sign out when your shift ends." : t("", "शिफ्ट खत्म होने पर लॉगआउट करें।", "பணி முடிந்ததும் வெளியேறவும்.")}</p>
    </main>
  );
}

function SignedIn({ session, setLang }: { session: Session; setLang: (l: Lang) => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [masters, setMasters] = useState<Omit<Masters, "byId" | "reload"> | null>(null);
  const [error, setError] = useState("");
  const loadAll = useCallback(() => {
    loadMasters().then(setMasters).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    q<Row | null>(sb.from("profiles").select("id, full_name, role, location_ids, lang, login, active").eq("id", session.user.id).maybeSingle())
      .then((p) => {
        if (!p || !p.active) { setError("Your login is not set up yet. Ask the owner to add you in Admin > Staff."); return; }
        setMe({ ...p, role: actingRole(p.role) } as Me);
        if (!localStorage.getItem("th-lang") && p.lang) setLang(p.lang);
      })
      .catch((e: Error) => {
        const cached = localStorage.getItem("th-me");
        if (cached) setMe(JSON.parse(cached)); else setError(e.message);
      });
    loadAll();
  }, [session.user.id, loadAll, setLang]);
  useEffect(() => { if (me) localStorage.setItem("th-me", JSON.stringify(me)); }, [me]);

  if (error) return <main className="page narrow"><Err error={error} /><Btn onClick={() => sb.auth.signOut()}>Sign out</Btn></main>;
  if (!me || !masters) return <Splash />;
  const m: Masters = { ...masters, byId: index(masters), reload: loadAll };
  return (
    <MeCtx.Provider value={me}>
      <MastersCtx.Provider value={m}>
        <Shell setLang={setLang} />
      </MastersCtx.Provider>
    </MeCtx.Provider>
  );
}

function Shell({ setLang }: { setLang: (l: Lang) => void }) {
  const t = useT();
  const route = useRoute();
  const online = useOnline();
  const out = useOutbox();
  const [, force] = useState(0);
  useEffect(() => onInstallChange(() => force((x) => x + 1)), []);
  const [menu, setMenu] = useState(false);

  const me = useMe();
  const [r0, r1, r2] = route;
  let screen;
  switch (r0) {
    case undefined: case "": screen = landsOnBoard(me.role) ? <Board /> : <Home />; break;
    case "more": screen = <Home />; break;
    case "receive": screen = <Receive billId={r1} more={r2} />; break;
    case "incoming": screen = <Incoming id={r1} more={r2} />; break;
    case "send": screen = <Send />; break;
    case "wastage": screen = <Wastage />; break;
    case "count": screen = <Count />; break;
    case "claims": screen = <Claims />; break;
    case "goods": screen = <Goods tab={r1} />; break;
    case "note": screen = <Note key={r1} id={r1} />; break;
    case "order": screen = <ShopOrder />; break;
    case "po": screen = <Orders key={r1} id={r1} />; break;
    case "cash": screen = <Cash tab={r1} />; break;
    case "shop": screen = <Shop id={r1} item={r2} />; break;
    case "item": screen = <ItemPrices key={r1} id={r1} />; break;
    case "outbox": screen = <Outbox />; break;
    case "board": screen = <Board />; break;
    case "bills": screen = <Bills />; break;
    case "bill": screen = <BillEdit id={r1} />; break;
    case "money": screen = <Money tab={r1} />; break;
    case "ledger": screen = <Ledger id={r1} />; break;
    case "reconcile": screen = <Reconcile tab={r1} />; break;
    case "prices": screen = <Prices tab={r1} />; break;
    case "menu": screen = <Menu tab={r1} />; break;
    case "sales": screen = <Sales tab={r1} />; break;
    case "reports": screen = <Reports tab={r1} />; break;
    case "admin": screen = <Admin tab={r1} />; break;
    case "staff": screen = <Staff />; break;
    case "salaries": screen = <Salaries />; break;
    default: screen = <Home />;
  }
  const account = (
    <button type="button" className="account" aria-expanded={menu} onClick={() => setMenu(!menu)} aria-label={t("Menu", "मेनू", "பட்டியல்")}>{(me.full_name.trim()[0] ?? "?").toUpperCase()}</button>
  );
  return (
    <NavProvider route={route} account={account}>
      {(!online || out.length > 0) && (
        <div className="signal">
          {!online && <span><Icon name="wifi_off" size={18} /> {t("Offline", "ऑफ़लाइन", "இணைப்பு இல்லை")}</span>}
          {out.length > 0 && <a href="#/outbox">{t("Waiting to send", "भेजना बाकी", "அனுப்ப காத்திருக்கிறது")}: {out.length}</a>}
        </div>
      )}
      {menu && <Menu_ close={() => setMenu(false)} setLang={setLang} />}
      {screen}
    </NavProvider>
  );
}

function Menu_({ close, setLang }: { close: () => void; setLang: (l: Lang) => void }) {
  const t = useT();
  const installable = canPrompt() && !isInstalled();
  useEffect(() => { const on = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; document.addEventListener("keydown", on); return () => document.removeEventListener("keydown", on); }, [close]);
  return (
    <div className="drop" onClick={close}>
      <div className="drop-body" onClick={(e) => e.stopPropagation()}>
        <Who />
        <LangSwitch setLang={(l) => { setLang(l); close(); }} />
        {installable && <Btn kind="primary" className="block" onClick={() => { promptInstall(); close(); }}>{t("Install app on this phone", "ऐप इंस्टॉल करें", "செயலியை நிறுவு")}</Btn>}
        {!installable && !isInstalled() && isIos() && <p className="muted small">{t("To install: Share › Add to Home Screen.")}</p>}
        <Btn className="block" onClick={async () => { await sb.auth.signOut(); close(); go(""); }}>{t("Sign out", "लॉगआउट", "வெளியேறு")}</Btn>
      </div>
    </div>
  );
}

function Who() {
  const t = useT();
  return (
    <MeCtx.Consumer>{(me) => (
      <p className="who"><strong>{me.full_name}</strong><br /><span className="muted">{me.login} · {t(roleName(me.role))}{seesAll(me.role) ? "" : ` · ${me.location_ids.length} ${t("place(s)")}`}</span></p>
    )}</MeCtx.Consumer>
  );
}
export const roleName = (r: string) => ({
  owner: "Owner", finance: "Accountant", admin: "Admin", godown: "Godown", store: "Shop", discrepancy: "Admin, deliveries & claims (Nawaz)", data_entry: "Data entry",
} as Record<string, string>)[r] ?? r;
