// Everything this person can open, with what is waiting. It is the first page for shops, the godown and the accountant;
// owners and admins open on the dashboard and reach this list through "More".
import { landsOnBoard, useNav } from "../nav";
import { useMe, useT } from "../lib";
import { Icon, Page } from "../ui";

export default function Home() {
  const t = useT();
  const me = useMe();
  const { groups } = useNav();
  const boss = landsOnBoard(me.role);
  return (
    <Page title={boss ? t("More", "और", "மேலும்") : `${t("Hello", "नमस्ते", "வணக்கம்")}, ${me.full_name.split(" ")[0]}`}>
      {groups.map((g, i) => (
        <section key={i} className="places-group">
          {g.title && <h2>{g.title}</h2>}
          <nav className={`places ${boss ? "" : "big"}`} aria-label={g.title || t("Jobs", "काम", "வேலைகள்")}>
            {g.list.map((x) => (
              <a key={x.href} href={`#/${x.href}`} className="tile">
                <span className="tile-icon"><Icon name={x.icon} size={boss ? 22 : 26} /></span>
                <span className="tile-text"><strong>{x.label}</strong>{x.sub && <small className={x.done ? "ok" : ""}>{x.done && <Icon name="check" size={16} className="inline" />}{x.sub}</small>}</span>
                {!!x.badge && <span className={`badge ${x.tone ?? ""}`}>{x.badge}</span>}
                <Icon name="chevron_right" size={20} className="go" />
              </a>
            ))}
          </nav>
        </section>
      ))}
    </Page>
  );
}
