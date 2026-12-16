// Pieces several screens share: which place am I working at, item lookups.
import { useEffect, useState } from "react";
import { useMasters } from "./data";
import { seesAll, useMe, useT, type Row } from "./lib";
import { Choice, Field, Select } from "./ui";

/** The places this person can act for (all active ones for owners), optionally of given types. */
export function useMyPlaces(types?: string[]) {
  const me = useMe();
  const m = useMasters();
  return m.locations.filter((l) => l.active && (seesAll(me.role) || me.location_ids.includes(l.id)) && (!types || types.includes(l.type)));
}

/** Remembers the last place picked on this phone. */
export function usePlace(types?: string[]): [string, (id: string) => void, Row[]] {
  const places = useMyPlaces(types);
  const key = `th-place-${(types ?? ["any"]).join("-")}`;
  const [id, setId] = useState(() => {
    const saved = localStorage.getItem(key);
    return places.find((p) => p.id === saved)?.id ?? places[0]?.id ?? "";
  });
  useEffect(() => { if (!places.find((p) => p.id === id) && places[0]) setId(places[0].id); }, [places, id]);
  const set = (v: string) => { setId(v); localStorage.setItem(key, v); };
  return [id, set, places];
}

export function PlacePicker({ value, onChange, places }: { value: string; onChange: (v: string) => void; places: Row[] }) {
  const t = useT();
  if (places.length <= 1) return places[0] ? <p className="place">📍 {places[0].name}</p> : <p className="error">{t("You are not set up for any shop yet. Ask the owner.", "आप किसी दुकान के लिए सेट नहीं हैं।", "நீங்கள் எந்த கடைக்கும் அமைக்கப்படவில்லை.")}</p>;
  if (places.length <= 4) {
    return <Field label={t("Where", "कहाँ", "எங்கே")}><Choice value={value} onChange={onChange} cols={2} options={places.map((p) => ({ value: p.id, label: p.name }))} /></Field>;
  }
  return <Field label={t("Where", "कहाँ", "எங்கே")}><Select value={value} onChange={onChange} options={places.map((p) => ({ value: p.id, label: p.name }))} /></Field>;
}

export const unitOf = (items: Map<string, Row>, id: string) => items.get(id)?.base_unit ?? "";
