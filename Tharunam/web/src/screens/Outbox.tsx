// Work saved on this phone while offline, waiting to be sent.
import { flush, removeOut, retryOut, useOnline, useOutbox } from "../outbox";
import { useT, when } from "../lib";
import { Btn, Chip, Empty, Page } from "../ui";

export default function Outbox() {
  const t = useT();
  const items = useOutbox();
  const online = useOnline();
  return (
    <Page title={t("Waiting to send", "भेजना बाकी", "அனுப்ப காத்திருக்கிறது")} back="">
      <p className="muted">{online ? t("Online. Sending now…", "ऑनलाइन। भेजा जा रहा है…", "இணைப்பு உள்ளது. அனுப்புகிறது…") : t("No signal. These go out by themselves when the phone is back online.", "नेटवर्क आने पर अपने आप भेजा जाएगा।", "இணைப்பு வந்ததும் தானாக அனுப்பப்படும்.")}</p>
      {online && items.length > 0 && <Btn className="block" onClick={() => flush()}>{t("Send now", "अभी भेजें", "இப்போது அனுப்பு")}</Btn>}
      {!items.length && <Empty>{t("Nothing waiting.", "कुछ बाकी नहीं।", "எதுவும் இல்லை.")}</Empty>}
      <ul className="cards">
        {items.map((x) => (
          <li key={x.id} className="card">
            <strong>{x.label}</strong>
            <span className="muted">{when(x.created)} · {x.files.length ? `${x.files.length} ${t("photo(s)", "फ़ोटो", "படங்கள்")}` : ""}</span>
            {x.error ? <><Chip tone="bad">{t("Refused", "अस्वीकार", "மறுக்கப்பட்டது")}</Chip> <span className="error">{x.error}</span>
              <div className="row-btns"><Btn small onClick={() => retryOut(x)}>{t("Try again", "फिर से", "மீண்டும்")}</Btn>
                <Btn small kind="danger" onClick={() => { if (confirm(t("Delete this from the phone?"))) removeOut(x.id); }}>{t("Delete", "हटाएँ", "நீக்கு")}</Btn></div></>
              : <Chip tone="wait">{t("Waiting", "बाकी", "காத்திருக்கிறது")}</Chip>}
          </li>
        ))}
      </ul>
    </Page>
  );
}
