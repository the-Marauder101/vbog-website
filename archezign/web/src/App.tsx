import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { backend, type Me } from "./backend";
import { BillForm, NewBill } from "./BillForm";
import type { IconName } from "./icons";
import type { Data } from "./ledger";
import { go, useRoute } from "./lib";
import type { Job } from "./outbox";
import { canPrompt, onInstallChange, promptInstall } from "./pwa";
import { warmUpReader } from "./reader";
import { All, BillView, Home, SiteLedger, Sites, VendorLedger, Vendors, VoucherView, Waiting } from "./screens";
import { Btn, Err, Field, Icon, Page } from "./ui";
import { VoucherForm } from "./Voucher";

type App = {
  data: Data; me: Me; waiting: Job[]; reload: () => Promise<void>; refreshWaiting: () => void; sendNow: () => void;
  say: (text: string) => void; startBill: (files: File[]) => void;
};
const Ctx = createContext<App>(null!);
export const useApp = () => useContext(Ctx);
const TABS: [string, string, IconName, string[]][] = [["", "Home", "home", ["", "waiting"]], ["sites", "Sites", "location_on", ["sites", "site"]], ["vendors", "Vendors", "storefront", ["vendors", "vendor"]], ["all", "Entries", "list_alt", ["all", "bill", "voucher"]]];

export default function Root() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState("");
  const who = useCallback(() => { setError(""); backend.me().then(setMe).catch((e: Error) => setError(e.message)); }, []);
  useEffect(who, [who]);
  if (error) return <main className="page"><h1>Cannot open the app</h1><Err>{error}</Err><Btn kind="main" onClick={who}>Try again</Btn></main>;
  if (me === undefined) return <p className="empty">Opening…</p>;
  if (!me) return <SignIn onIn={who} />;
  if (!me.role) return <main className="page"><h1>No access yet</h1><p>You are signed in, but nobody has added you to Archezign's team list.</p><Btn onClick={() => backend.signOut().then(who)}>Sign out</Btn></main>;
  return <Main me={me} onOut={who} />;
}

function SignIn({ onIn }: { onIn: () => void }) {
  const [user, setUser] = useState(""), [pw, setPw] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  return (
    <main className="signin"><form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); try { await backend.signIn(user, pw); onIn(); } catch (x) { setError((x as Error).message); } finally { setBusy(false); } }}>
      <h1>Archezign bills</h1>
      <Field label="Username"><input id="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={user} onChange={(e) => setUser(e.target.value)} required /></Field>
      <Field label="Password"><input id="password" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
      <Err>{error}</Err><Btn kind="main" type="submit" className="wide" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Btn>
    </form></main>
  );
}

function Main({ me, onOut }: { me: Me; onOut: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(""), [toast, setToast] = useState(""), [menu, setMenu] = useState(false);
  const [waiting, setWaiting] = useState<Job[]>([]);
  const [shot, setShot] = useState<{ n: number; files: File[] }>({ n: 0, files: [] });
  const [, redraw] = useState(0);
  const [screen, id] = useRoute();

  const reload = useCallback(async () => { try { setData(await backend.load()); setError(""); } catch (e) { setError((e as Error).message); } setWaiting(await backend.waiting().catch(() => [])); }, []);
  const refreshWaiting = useCallback(() => { backend.waiting().then(setWaiting).catch(() => {}); }, []);
  const sendNow = useCallback(async () => { const n = await backend.sendWaiting(); if (n) { setToast(`${n} waiting ${n === 1 ? "entry" : "entries"} sent`); await reload(); } else refreshWaiting(); }, [reload, refreshWaiting]);
  useEffect(() => {
    reload().then(sendNow);
    const back = () => { if (document.visibilityState === "visible") reload().then(sendNow); };
    window.addEventListener("online", sendNow); document.addEventListener("visibilitychange", back);
    const t = setInterval(sendNow, 60_000), off = onInstallChange(() => redraw((x) => x + 1));
    return () => { window.removeEventListener("online", sendNow); document.removeEventListener("visibilitychange", back); clearInterval(t); off(); };
  }, [reload, sendNow]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 4000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => setMenu(false), [screen, id]);

  if (!data) return error ? <main className="page"><Err>{error}</Err><Btn onClick={reload}>Try again</Btn></main> : <p className="empty">Opening…</p>;
  const startBill = (files: File[]) => { warmUpReader(); setShot((s) => ({ n: s.n + 1, files })); go("newbill"); };
  const app: App = { data, me, waiting, reload, refreshWaiting, sendNow, say: setToast, startBill };
  const view = () => {
    switch (screen) {
      case "sites": return <Sites />;
      case "site": return <SiteLedger key={id} id={id} />;
      case "vendors": return <Vendors />;
      case "vendor": return <VendorLedger key={id} id={id} />;
      case "all": return <All />;
      case "bill": return <BillView key={id} id={id} />;
      case "voucher": return <VoucherView key={id} id={id} />;
      case "newbill": return <NewBill key={shot.n} files={shot.files} />;
      case "typebill": return <BillForm />;
      case "newvoucher": return <VoucherForm />;
      case "waiting": return <Waiting />;
      case "": case "home": return <Home />;
      default: return <Page title="Not found" back=""><p>There is no such page.</p></Page>;
    }
  };
  return (
    <Ctx.Provider value={app}>
      {backend.sample && <p className="sample">Preview with made-up entries. Nothing you add is kept.</p>}
      {view()}
      <nav className="tabs">{TABS.map(([to, label, icon, on]) => <a key={to} href={`#${to || "home"}`} aria-current={on.includes(screen) || (to === "" && screen === "home") ? "page" : undefined}><Icon name={icon} />{label}</a>)}
        {!backend.sample && <button type="button" onClick={() => setMenu(!menu)} aria-expanded={menu}><Icon name="account_circle" />Account</button>}</nav>
      {menu && <div className="menu"><p>{me.name}</p>{canPrompt() && <Btn onClick={promptInstall}>Install on this phone</Btn>}
        <Btn disabled={waiting.length > 0} onClick={() => backend.signOut().then(onOut)}>{waiting.length ? "Entries still waiting to send" : "Sign out"}</Btn></div>}
      {toast && <p className="toast" role="status">{toast}</p>}
    </Ctx.Provider>
  );
}
