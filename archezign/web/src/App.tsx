import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { backend, type Me } from "./backend";
import { BillForm, NewBill } from "./BillForm";
import type { IconName } from "./icons";
import { EngineerHome, Home, Money } from "./money";
import type { All as AllData } from "./plan";
import { go, useRoute } from "./lib";
import type { Job } from "./outbox";
import { canPrompt, onInstallChange, promptInstall } from "./pwa";
import { warmUpReader } from "./reader";
import { All, BillView, LedgerList, SiteLedger, Sites, VendorLedger, VoucherView, Waiting } from "./screens";
import { isOffice, ReportForm, SiteClient, SiteFiles, SiteForm, SiteProgress, StagesForm, StepView } from "./sites";
import { Btn, Err, Field, Icon, Page } from "./ui";
import { SimpleHome, SimpleSiteLedger, SimpleSites, SimpleVendors } from "./simple";
import { NewTask, SiteWork, TaskView } from "./work";
import { VoucherForm } from "./Voucher";

type App = {
  data: AllData; me: Me; waiting: Job[]; reload: () => Promise<void>; refreshWaiting: () => void; sendNow: () => void;
  full: boolean; setFull: (on: boolean) => void;   // full: every module. Otherwise bills and vouchers only
  /** True when somebody else changed this record since the form was opened. */
  changed: (pick: (d: AllData) => unknown, opened: AllData) => Promise<boolean>;
  say: (text: string) => void; startBill: (files: File[]) => void;
};
const Ctx = createContext<App>(null!);
export const CHANGED = "Somebody else changed this while you had it open. Go back and open it again to see their change, then make yours.";
export const useApp = () => useContext(Ctx);
const FULL = "az-full";
const SIMPLE_TABS: typeof TABS = [["", "Home", "home", ["", "waiting"]], ["sites", "Sites", "location_on", ["sites", "ledgers", "site", "costs"]], ["vendors", "Vendors", "storefront", ["vendors", "vendor"]], ["all", "Entries", "list_alt", ["all", "bill", "voucher"]]];
const TABS: [string, string, IconName, string[]][] = [["", "Home", "home", ["", "waiting"]], ["sites", "Sites", "location_on", ["sites", "ledgers", "site", "client", "costs", "files", "setup", "report", "step", "stages", "work", "task", "newmaterial", "newlabour", "newsnag"]], ["money", "Money", "currency_rupee", ["money", "vendors", "vendor", "check"]], ["all", "Entries", "list_alt", ["all", "bill", "voucher"]]];

export default function Root() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState("");
  const who = useCallback(() => { setError(""); backend.me().then(setMe).catch((e: Error) => setError(e.message)); }, []);
  useEffect(who, [who]);
  useEffect(() => backend.onSignedOut(who), [who]);
  if (error) return <main className="page"><h1>Cannot open the app</h1><Err>{error}</Err><Btn kind="main" onClick={who}>Try again</Btn></main>;
  if (me === undefined) return <p className="empty">Opening…</p>;
  if (!me) return <SignIn onIn={who} />;
  if (!me.role) return <main className="page"><h1>No access yet</h1><p>You are signed in, but nobody has added you to Archezign's team list.</p><Btn onClick={() => backend.signOut().then(who)}>Sign out</Btn></main>;
  return <Main key={backend.sample ? "sample" : me.id} me={me} onOut={who} />;
}

function SignIn({ onIn }: { onIn: () => void }) {
  const [user, setUser] = useState(""), [pw, setPw] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  return (
    <main className="signin"><form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); try { await backend.signIn(user, pw); onIn(); } catch (x) { setError((x as Error).message); } finally { setBusy(false); } }}>
      <h1>Archezign</h1>
      <Field label="Username"><input id="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={user} onChange={(e) => setUser(e.target.value)} required /></Field>
      <Field label="Password"><input id="password" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
      <Err>{error}</Err><Btn kind="main" type="submit" className="wide" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Btn>
    </form></main>
  );
}

function Main({ me, onOut }: { me: Me; onOut: () => void }) {
  const [data, setData] = useState<AllData | null>(() => backend.cached(me.id));
  const [error, setError] = useState(""), [toast, setToast] = useState(""), [menu, setMenu] = useState(false);
  const [waiting, setWaiting] = useState<Job[]>([]);
  const [shot, setShot] = useState<{ n: number; files: File[] }>({ n: 0, files: [] });
  const [wantsFull, setWantsFull] = useState(() => { try { return localStorage.getItem(FULL) === "1"; } catch { return false; } });
  const [, redraw] = useState(0);
  const [screen, id] = useRoute();

  const reload = useCallback(async () => { try { const fresh = await backend.load(); setData((old) => (JSON.stringify(old) === JSON.stringify(fresh) ? old : fresh)); setError(""); } catch (e) { setError((e as Error).message); } setWaiting(await backend.waiting().catch(() => [])); }, []);
  const refreshWaiting = useCallback(() => { backend.waiting().then(setWaiting).catch(() => {}); }, []);
  const sendNow = useCallback(async () => { const n = await backend.sendWaiting(); if (n) { setToast(`${n} waiting ${n === 1 ? "entry" : "entries"} sent`); await reload(); } else refreshWaiting(); }, [reload, refreshWaiting]);
  useEffect(() => {
    reload().then(sendNow);
    const back = () => { if (document.visibilityState === "visible") reload().then(sendNow); };
    window.addEventListener("online", sendNow); document.addEventListener("visibilitychange", back);
    // others may be working too, so look for their changes every minute
    const t = setInterval(() => { if (document.visibilityState === "visible") reload(); sendNow(); }, 60_000), off = onInstallChange(() => redraw((x) => x + 1));
    return () => { window.removeEventListener("online", sendNow); document.removeEventListener("visibilitychange", back); clearInterval(t); off(); };
  }, [reload, sendNow]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 4000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => setMenu(false), [screen, id]);

  if (!data) return error ? <main className="page"><Err>{error}</Err><Btn onClick={reload}>Try again</Btn></main> : <p className="empty">Opening…</p>;
  const startBill = (files: File[]) => { warmUpReader(); setShot((s) => ({ n: s.n + 1, files })); go("newbill"); };
  const office = isOffice(me.role), full = wantsFull || !office;      // a site engineer's work is all in the full app
  const setFull = (on: boolean) => { try { localStorage.setItem(FULL, on ? "1" : ""); } catch { /* asked again next time */ } setWantsFull(on); setMenu(false); go("home"); window.scrollTo(0, 0); };
  const changed: App["changed"] = async (pick, opened) => { const fresh = await backend.load(); return JSON.stringify(pick(fresh)) !== JSON.stringify(pick(opened)); };
  const app: App = { changed, full, setFull, data, me, waiting, reload, refreshWaiting, sendNow, say: setToast, startBill };
  const forEngineer = ["", "home", "sites", "site", "files", "report", "step", "waiting", "work", "task", "newmaterial", "newlabour", "newsnag"];
  const view = () => {
    if (!office && !forEngineer.includes(screen)) return <Page title="Not for your login" back=""><p>The office looks after this page.</p></Page>;
    if (!full) switch (screen) {
      case "": case "home": return <SimpleHome />;
      case "sites": case "ledgers": return <SimpleSites />;
      case "site": case "costs": return <SimpleSiteLedger key={id} id={id} />;
      case "vendors": return <SimpleVendors />;
      case "vendor": case "all": case "bill": case "voucher": case "newbill": case "typebill": case "newvoucher": case "waiting": break;
      default: return <Page title="This is in the full app" back=""><Btn kind="main" onClick={() => setFull(true)}>Go to full app</Btn></Page>;
    }
    switch (screen) {
      case "sites": return <Sites />;
      case "ledgers": return <Page title="Site ledgers" back=""><LedgerList /></Page>;
      case "site": return <SiteProgress key={id} id={id} />;
      case "client": return <SiteClient key={id} id={id} />;
      case "costs": return <SiteLedger key={id} id={id} />;
      case "files": return <SiteFiles key={id} id={id} />;
      case "setup": return <SiteForm key={id} id={id} />;
      case "work": return <SiteWork key={id} id={id} />;
      case "task": return <TaskView key={id} id={id} />;
      case "newmaterial": case "newlabour": case "newsnag": return <NewTask key={screen + id} kind={screen.slice(3) as "material"} siteId={id} />;
      case "stages": return <StagesForm key={id} id={id} />;
      case "report": return <ReportForm key={id} id={id} />;
      case "step": return <StepView key={id} id={id} />;
      case "money": case "vendors": case "check": return <Money tab={screen} />;
      case "vendor": return <VendorLedger key={id} id={id} />;
      case "all": return <All />;
      case "bill": return <BillView key={id} id={id} />;
      case "voucher": return <VoucherView key={id} id={id} />;
      case "newbill": return <NewBill key={shot.n} files={shot.files} />;
      case "typebill": return <BillForm />;
      case "newvoucher": return <VoucherForm />;
      case "waiting": return <Waiting />;
      case "": case "home": return office ? <Home /> : <EngineerHome />;
      default: return <Page title="Not found" back=""><p>There is no such page.</p></Page>;
    }
  };
  return (
    <Ctx.Provider value={app}>
      {backend.sample && <div className="sample"><p>Preview with made-up entries. Nothing you add is kept.</p><p>See it as: {(["owner", "engineer"] as const).map((r) => <button type="button" key={r} aria-pressed={me.role === r} onClick={() => { backend.viewAs?.(r); go("home"); onOut(); reload(); }}>{r === "owner" ? "Owner" : "Site engineer"}</button>)}</p></div>}
      {error && <p className="notice stale"><Icon name="cloud_off" /><span>Could not get the latest: {error}</span><Btn onClick={reload}>Try again</Btn></p>}
      {view()}
      <nav className="tabs">{(full ? TABS : SIMPLE_TABS).filter(([to]) => office || to === "" || to === "sites").map(([to, label, icon, on]) => <a key={to} href={`#${to || "home"}`} aria-current={on.includes(screen) || (to === "" && screen === "home") ? "page" : undefined}><Icon name={icon} />{label}</a>)}
        {!backend.sample && <button type="button" onClick={() => setMenu(!menu)} aria-expanded={menu}><Icon name="account_circle" />Account</button>}</nav>
      {menu && <div className="menu"><p>{me.name}</p>{office && <Btn onClick={() => setFull(!full)}>{full ? "Back to bills only" : "Go to full app"}</Btn>}{canPrompt() && <Btn onClick={promptInstall}>Install on this phone</Btn>}
        <Btn disabled={waiting.length > 0} onClick={() => backend.signOut().then(onOut)}>{waiting.length ? "Entries still waiting to send" : "Sign out"}</Btn></div>}
      {toast && <p className="toast" role="status">{toast}</p>}
    </Ctx.Provider>
  );
}
