import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { MemoryRouter, Routes, Route, NavLink, useNavigate } from "react-router-dom";

/* ============================================================
   SmartSchool — Prototype React fonctionnel
   - Assistant vocal réel : Web Speech API (STT) + speechSynthesis (TTS)
   - Compréhension français / créole haïtien / mélange
   - Mémoire contextuelle multi-tours (slot filling)
   - Données réellement mutées (élèves, notes, absences, finances)
   - Mode en ligne / local avec file de synchronisation
   - Super Admin : établissements, abonnements 20 USD, paiements
   - Journal d'audit
   ============================================================ */

const uid = () => Math.random().toString(36).slice(2, 10);

/* ---------- Données initiales ---------- */
const initialDB = () => ({
  etablissement: { id: "ETB-001", nom: "Centre Scolaire Saint-Louis du Nord", actif: true },
  classes: [
    { id: "C7", nom: "7e année fondamentale", cycle: "Fondamental" },
    { id: "C8", nom: "8e année fondamentale", cycle: "Fondamental" },
    { id: "C9", nom: "9e année fondamentale", cycle: "Fondamental" },
  ],
  eleves: [
    { id: "E1", nom: "Jean Pierre", classeId: "C8", naissance: "2011-04-12", genre: "M" },
    { id: "E2", nom: "Marie Claire Louis", classeId: "C8", naissance: "2011-09-03", genre: "F" },
    { id: "E3", nom: "Wilner Joseph", classeId: "C9", naissance: "2010-01-25", genre: "M" },
    { id: "E4", nom: "Nadège Baptiste", classeId: "C7", naissance: "2012-06-30", genre: "F" },
    { id: "E5", nom: "Samuel Désir", classeId: "C9", naissance: "2010-11-08", genre: "M" },
  ],
  matieres: [
    { id: "M1", nom: "Mathématiques" },
    { id: "M2", nom: "Français" },
    { id: "M3", nom: "Créole" },
  ],
  notes: [
    { id: "N1", eleveId: "E1", matiereId: "M1", periode: "P1", valeur: 7.5 },
    { id: "N2", eleveId: "E1", matiereId: "M2", periode: "P1", valeur: 6 },
    { id: "N3", eleveId: "E2", matiereId: "M1", periode: "P1", valeur: 9 },
    { id: "N4", eleveId: "E3", matiereId: "M1", periode: "P1", valeur: 8 },
    { id: "N5", eleveId: "E3", matiereId: "M2", periode: "P1", valeur: 7 },
    { id: "N6", eleveId: "E5", matiereId: "M1", periode: "P1", valeur: 5 },
  ],
  absences: [
    { id: "A1", eleveId: "E1", date: "2026-12-08", type: "absence", motif: "" },
    { id: "A2", eleveId: "E1", date: "2026-12-09", type: "retard", motif: "trafic" },
    { id: "A3", eleveId: "E5", date: "2026-12-09", type: "absence", motif: "maladie" },
    { id: "A4", eleveId: "E5", date: "2026-12-07", type: "absence", motif: "" },
  ],
  finances: [
    { id: "F1", eleveId: "E1", libelle: "Frais de scolarité - Décembre", montant: 50, statut: "payé", methode: "MonCash" },
    { id: "F2", eleveId: "E3", libelle: "Frais de scolarité - Décembre", montant: 50, statut: "impayé", methode: "" },
    { id: "F3", eleveId: "E5", libelle: "Frais d'inscription", montant: 20, statut: "impayé", methode: "" },
  ],
  abonnements: [
    { id: "AB1", etablissement: "Centre Scolaire Saint-Louis du Nord", debut: "2026-09-01", expiration: "2027-09-01", tarif: 20, statut: "actif", paiements: [{ date: "2026-09-01", montant: 20, methode: "MonCash", ref: "MC-8842" }] },
    { id: "AB2", etablissement: "École Nationale de Borgne", debut: "2026-10-15", expiration: "2026-12-31", tarif: 20, statut: "expiré bientôt", paiements: [{ date: "2026-10-15", montant: 20, methode: "NatCash", ref: "NC-1120" }] },
  ],
  audit: [],
  syncQueue: [],
  version: 1,
});

const nomClasse = (db, id) => (db.classes.find((c) => c.id === id) || {}).nom || id;
const eleve = (db, id) => db.eleves.find((e) => e.id === id);
const moyenne = (db, eleveId, periode) => {
  const ns = db.notes.filter((n) => n.eleveId === eleveId && (!periode || n.periode === periode));
  if (!ns.length) return null;
  return ns.reduce((s, n) => s + n.valeur, 0) / ns.length;
};
const appreciation = (m) => {
  if (m == null) return "";
  if (m >= 9) return "Excellent";
  if (m >= 8) return "Très bien";
  if (m >= 7) return "Bien";
  if (m >= 6.5) return "Assez bien";
  if (m >= 5) return "Passable";
  return "Insuffisant";
};
const dateFR = (d) => new Date(d + "T12:00:00").toLocaleDateString("fr-FR");

/* ---------- Reconnaissance d'intention FR / Kreyòl / mixte ---------- */
function normalize(s) {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

function findClasse(db, text) {
  const t = normalize(text);
  return db.classes.find((c) => t.includes(normalize(c.nom))) ||
    db.classes.find((c) => t.match(new RegExp("\\b" + c.id.toLowerCase().replace("c", "") + "e?\\b"))) || null;
}

function findEleve(db, text) {
  const t = normalize(text);
  let best = null, bestLen = 0;
  for (const e of db.eleves) {
    const parts = normalize(e.nom).split(" ");
    for (const p of parts) {
      if (p.length >= 3 && t.includes(p) && p.length > bestLen) { best = e; bestLen = p.length; }
    }
  }
  return best;
}

function extractNaissance(text) {
  const m = text.match(/(\d{1,2})\s*(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\s*(\d{4})/i) ||
    text.match(/(\d{4})-(\d{2})-(\d{2})/);
  const mois = { janvier: "01", fevrier: "02", mars: "03", avril: "04", mai: "05", juin: "06", juillet: "07", aout: "08", septembre: "09", octobre: "10", novembre: "11", decembre: "12" };
  if (m && m[2]) {
    const j = m[1].padStart(2, "0");
    return `${m[3]}-${mois[m[2].toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")] || "01"}-${j}`;
  }
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

function detectLang(text) {
  const t = normalize(text);
  const kr = ["yon","elèv","nan","klas","konbyen","ki","jodi","montre","fè","nouvo","mwen","anpil","genyen","absans","kite","ban mwen","sa a","pou mwen","apa","se"];
  const fr = ["ajoute","combien","les","des","élève","classe","montrez","fais","nouveau","je veux","absences","donne","prépare"];
  const k = kr.filter((w) => t.includes(w)).length;
  const f = fr.filter((w) => t.includes(w)).length;
  return k > f ? "Kreyòl" : k > 0 && f > 0 ? "Mixte FR/Kreyòl" : "Français";
}

/* Analyse une commande -> { action, args } */
function parseCommand(db, text) {
  const t = normalize(text);
  const has = (...ws) => ws.some((w) => t.includes(w));

  if (has("annule", "anule")) return { action: "cancel" };
  if (has("repete", "repèt", "repete", "repete ce que", "sa mwen di")) return { action: "repeat" };

  if ((has("ajoute", "ajouter", "inscris", "kreye") && has("eleve", "elèv")) || has("nouvo elèv", "nouvel eleve", "nouvo eleve")) {
    return { action: "addEleve", nom: null, classe: findClasse(db, text), naissance: extractNaissance(text) };
  }
  if (has("carnet", "bulletin", "rapport scolaire")) {
    const classe = findClasse(db, text);
    const el = findEleve(db, text);
    return { action: "carnet", cible: el, classe: el ? null : classe, all: !el && !classe && has("tout", "tous") };
  }
  if (has("absans", "absence", "abzan", "ki pa vin", "retard", "reta")) {
    if (has("enregistre", "mete", "noter", "fè yon")) {
      const el = findEleve(db, text);
      return { action: "addAbsence", cible: el, type: has("retard", "reta") ? "retard" : "absence" };
    }
    return { action: "statsAbsences" };
  }
  if (has("note", "nòt", "moyenne", "mwayèn", "rezilta", "resultat", "résultat", "performance")) {
    const el = findEleve(db, text);
    const classe = el ? null : findClasse(db, text);
    return { action: "resultats", cible: el, classe, best: has("meilleur", "pi fo", "pi kichòy", "performant") };
  }
  if (has("paiement", "paye", "peye", "impaye", "impayé", " finans", "kob", "argent", "recette")) {
    if (has("enregistre", "fè yon", "payer", "peye")) {
      const el = findEleve(db, text);
      const montant = parseFloat((text.match(/(\d+([.,]\d+)?)\s*(dollar|usd|gourde)?/i) || [])[1]);
      const methode = has("moncash") ? "MonCash" : has("natcash") ? "NatCash" : "espèces";
      return { action: "addPaiement", cible: el, montant: montant || 50, methode };
    }
    return { action: "finances" };
  }
  if (has("abonnement", "lisans", "license", "subscription", "ekspirasyon", "expiration")) {
    return { action: "abonnements" };
  }
  if (has("combien", "konbyen", "sa ki gen", "liste", "montre", "montrez", "ki elèv", "statistique")) {
    if (has("eleve", "elèv") && has("classe", "klas")) return { action: "listeClasse", classe: findClasse(db, text) };
    return { action: "stats" };
  }
  if (has("audit", "journal", "ki ki fè", "qui a fait")) return { action: "audit" };
  if (has("sync", "senkronize", "envoyer", "pouse done")) return { action: "sync" };
  if (has("bonjou", "bonjour", "hello", "sali", "bonswa")) return { action: "greet" };
  if (has("aide", "ede", "help", "sa ou ka fè")) return { action: "help" };
  return { action: "unknown" };
}

/* ---------- Icônes SVG inline ---------- */
const Mic = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><path d="M12 19v3" />
  </svg>
);

/* ---------- Composant principal ---------- */
const STORAGE_KEY = "smartschool_db_v1";
const loadDB = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...initialDB(), ...JSON.parse(raw) };
  } catch (e) {}
  return initialDB();
};

export default function App() {
  const [db, setDb] = useState(loadDB);
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); } catch (e) {}
  }, [db]);
  const [online, setOnline] = useState(true);
  const [page, setPage] = useState("voice");
  const [lang, setLang] = useState("auto");
  const [messages, setMessages] = useState([]);
  const [listening, setListening] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [pending, setPending] = useState(null); // slot filling en cours
  const [carnetView, setCarnetView] = useState(null);
  const recRef = useRef(null);
  const endedRef = useRef(false);

  const push = (role, text, meta) => setMessages((m) => [...m, { id: uid(), role, text, meta, time: new Date(), lang: meta?.lang }]);

  /* ---------- Audit ---------- */
  const audit = (dbRef, action, detail) => {
    dbRef.audit.unshift({ id: uid(), date: new Date().toISOString(), action, detail, user: "Directeur (session)" });
  };
  /* ---------- Opérations réelles + file de sync si hors ligne ---------- */
  const mutate = (fn, action, detail) => {
    setDb((old) => {
      const next = { ...old, version: old.version + 1 };
      fn(next);
      audit(next, action, detail);
      if (!online) next.syncQueue = [...next.syncQueue, { op: action, detail, at: new Date().toISOString(), version: next.version }];
      return next;
    });
  };

  /* ---------- TTS ---------- */
  const speak = useCallback((text) => {
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang === "kr" ? "fr-FR" : lang === "fr" ? "fr-FR" : "fr-FR";
      u.onstart = () => setSpeaking(true);
      u.onend = () => setSpeaking(false);
      window.speechSynthesis.speak(u);
    } catch (e) { setSpeaking(false); }
  }, [lang]);

  /* ---------- Réponse de l'assistant (exécute de vraies actions) ---------- */
  const respond = useCallback((text, fromVoice) => {
    const det = detectLang(text);
    const reply = (r) => { push("ai", r, { lang: det }); speak(r); };

    /* --- Reprise d'un remplissage en cours (contexte) --- */
    if (pending) {
      const p = pending;
      const t0 = normalize(text);
      if (t0.includes("annul") || t0.includes("anule")) { setPending(null); reply("D'accord, opération annulée. / Ok, mwen anile li."); return; }
      if (p.action === "addEleve") {
        const cmd = parseCommand(db, text);
        if (cmd.action === "cancel") {
          setPending(null); reply("D'accord, opération annulée. / Ok, mwen anile li.");
          return;
        }
        const next = { ...p };
        if (!p.nom && !cmd.nom) {
          const words = text.trim().split(/\s+/).filter(w => w.length > 1);
          if (words.length >= 2 && words.length <= 4) next.nom = text.trim().replace(/^(je m'appelle|li rele|nommé|nonm se)\s*/i, "");
        }
        if (!next.classe) next.classe = cmd.classe || findClasse(db, text);
        if (!next.naissance) next.naissance = extractNaissance(text);
        if (next.nom && db.eleves.some((e) => normalize(e.nom) === normalize(next.nom))) {
          setPending(null); reply(`Un élève nommé « ${next.nom} » existe déjà dans les données locales. Je n'ai rien créé pour éviter un doublon. Utilisez sa fiche ou précisez un nom différent. / Yon elèv ki gen non sa a egziste deja.`);
          return;
        }
        if (next.nom && next.classe && next.naissance) {
          const newEl = { id: uid(), nom: next.nom, classeId: next.classe.id, naissance: next.naissance, genre: "?" };
          mutate((d) => { d.eleves.push(newEl); }, "Ajout élève (vocal)", `${next.nom} → ${next.classe.nom}, né(e) le ${next.naissance}`);
          setPending(null);
          reply(`C'est enregistré : ${next.nom} a bien été ajouté(e) à la ${next.classe.nom}, né(e) le ${dateFR(next.naissance)} (données locales de cette démo, pas une base de données partagée). / Se fini, ${next.nom} antre nan ${next.classe.nom}.`);
          return;
        }
        if (!next.nom) { setPending(next); reply("Quel est son nom complet ? / Ki non konpli li ?"); return; }
        if (!next.classe) { setPending(next); reply("Dans quelle classe l'inscrire ? / Nan ki klas nou vle mete l ?"); return; }
        setPending(next); reply("Quelle est sa date de naissance ? (par exemple : 12 avril 2011) / Kilè li fèt ?");
        return;
      }
      if (p.action === "addAbsence") {
        const el = findEleve(db, text);
        setPending(null);
        if (!el) { reply("Je n'ai pas trouvé cet élève. Répétez son nom complet, ou dites « annule ». / Mwen pa jwenn elèv sa a."); setPending(p); return; }
        mutate((d) => { d.absences.unshift({ id: uid(), eleveId: el.id, date: new Date().toISOString().slice(0, 10), type: p.type, motif: "" }); }, "Absence/retard (vocal)", `${p.type} — ${el.nom}`);
        reply(`${p.type === "retard" ? "Retard" : "Absence"} enregistré(e) pour ${el.nom} aujourd'hui (données locales). / Rejistre pou ${el.nom}.`);
        return;
      }
      if (p.action === "confirmPaiement") {
        if (t0.includes("oui") || t0.includes("wi") || t0.includes("confirm")) {
          const el = p.cible; setPending(null);
          mutate((d) => {
            const f = d.finances.find((x) => x.eleveId === el.id && x.statut === "impayé");
            if (f) { f.statut = "payé"; f.methode = p.methode; }
            else d.finances.push({ id: uid(), eleveId: el.id, libelle: "Paiement reçu", montant: p.montant, statut: "payé", methode: p.methode });
          }, "Paiement (vocal)", `${el.nom} — ${p.montant} USD via ${p.methode}`);
          reply(`Paiement de ${p.montant} USD enregistré pour ${el.nom} via ${p.methode} (données locales ; aucune transaction MonCash/NatCash réelle n'a été déclenchée).`);
        } else {
          setPending(null); reply("D'accord, rien n'a été enregistré. / Ok, anyen pa rejistre.");
        }
        return;
      }
      if (p.action === "carnet") {
        const el = findEleve(db, text);
        setPending(null);
        if (!el) { reply("Je n'ai pas trouvé cet élève. Répétez son nom complet, ou dites « annule »."); setPending(p); return; }
        setCarnetView([el]); setPage("carnets");
        reply(`Voici le carnet de ${el.nom}, calculé à partir des notes enregistrées localement.`);
        return;
      }
      setPending(null);
    }

    /* --- Nouvelle commande --- */
    const cmd = parseCommand(db, text);
    switch (cmd.action) {
      case "greet":
        reply("Bonjour ! Je suis l'assistant vocal SmartSchool. Vous pouvez parler en français, en créole, ou mélanger les deux. Que voulez-vous faire ? / Bonjou ! An kòmanse.");
        break;
      case "help":
        reply("Je peux : ajouter un élève, consulter ou enregistrer des absences et retards, donner les moyennes et résultats, préparer les carnets scolaires, enregistrer un paiement MonCash ou NatCash, consulter les finances, les abonnements, le journal d'audit, et synchroniser les données locales vers le serveur.");
        break;
      case "cancel":
        setPending(null); reply("Il n'y a pas d'opération en cours à annuler. / Pa gen operasyon ki ap kouri.");
        break;
      case "repeat": {
        const last = [...messages].reverse().find((m) => m.role === "ai");
        if (last) { push("ai", last.text, {}); speak(last.text); } else reply("Je n'ai encore rien dit. / Mwen poko di anyen.");
        break;
      }
      case "addEleve": {
        if (cmd.nom && cmd.classe && cmd.naissance) {
          mutate((d) => { d.eleves.push({ id: uid(), nom: cmd.nom, classeId: cmd.classe.id, naissance: cmd.naissance, genre: "?" }); }, "Ajout élève (vocal)", `${cmd.nom} → ${cmd.classe.nom}`);
          reply(`${cmd.nom} a bien été ajouté(e) à la ${cmd.classe.nom} (données locales).`);
        } else {
          setPending({ action: "addEleve", nom: cmd.nom, classe: cmd.classe, naissance: cmd.naissance });
          const manq = !cmd.nom ? "Quel est son nom complet ?" : !cmd.classe ? "Dans quelle classe l'inscrire ?" : "Quelle est sa date de naissance ?";
          reply(manq);
        }
        break;
      }
      case "addAbsence": {
        if (!cmd.cible) { reply("De quel élève s'agit-il ? / Ki elèv la ?"); setPending({ action: "addAbsence", type: cmd.type }); return; }
        mutate((d) => { d.absences.unshift({ id: uid(), eleveId: cmd.cible.id, date: new Date().toISOString().slice(0, 10), type: cmd.type, motif: "" }); }, "Absence/retard (vocal)", `${cmd.type} — ${cmd.cible.nom}`);
        reply(`${cmd.type === "retard" ? "Retard" : "Absence"} enregistré(e) pour ${cmd.cible.nom} aujourd'hui. / ${cmd.type === "retard" ? "Reta" : "Absans"} pou ${cmd.cible.nom} rejistre.`);
        break;
      }
      case "statsAbsences": {
        const today = new Date().toISOString().slice(0, 10);
        const auj = db.absences.filter((a) => a.date === today);
        const parEl = {};
        db.absences.forEach((a) => { parEl[a.eleveId] = (parEl[a.eleveId] || 0) + 1; });
        const frequent = Object.entries(parEl).filter(([, n]) => n >= 2).map(([id]) => eleve(db, id)?.nom).filter(Boolean);
        reply(`Aujourd'hui : ${auj.length} absence(s)/retard(s). Depuis le début : ${db.absences.length} au total. ${frequent.length ? "Élèves régulièrement absents : " + frequent.join(", ") + "." : "Aucun élève en absentéisme répété."}`);
        break;
      }
      case "resultats": {
        if (cmd.best) {
          const classements = db.eleves.map((e) => ({ e, m: moyenne(db, e.id) })).filter((x) => x.m != null).sort((a, b) => b.m - a.m).slice(0, 3);
          reply(classements.length ? "Meilleurs élèves : " + classements.map((x, i) => `${i + 1}. ${x.e.nom} (${x.m.toFixed(2)}/10)`).join(", ") + "." : "Pas encore de notes enregistrées.");
          return;
        }
        if (cmd.cible) {
          const m = moyenne(db, cmd.cible.id);
          const ns = db.notes.filter((n) => n.eleveId === cmd.cible.id);
          reply(m == null ? `Aucune note pour ${cmd.cible.nom}.` : `Moyenne de ${cmd.cible.nom} : ${m.toFixed(2)}/10, ${appreciation(m)}. Détail : ` + ns.map((n) => `${(db.matieres.find((mt) => mt.id === n.matiereId) || {}).nom} ${n.valeur}`).join(", ") + ".");
        } else if (cmd.classe) {
          const list = db.eleves.filter((e) => e.classeId === cmd.classe.id).map((e) => ({ e, m: moyenne(db, e.id) }));
          const withM = list.filter((x) => x.m != null);
          reply(withM.length ? `${cmd.classe.nom} : ${withM.length} élève(s) noté(s), moyenne de classe ${(withM.reduce((s, x) => s + x.m, 0) / withM.length).toFixed(2)}/10.` : `Pas de notes pour ${cmd.classe.nom}.`);
        } else {
          reply("De quel élève ou de quelle classe parlez-vous ? / Kilè elèv oswa klas ou vle a ?");
        }
        break;
      }
      case "carnet": {
        let cibles = [];
        if (cmd.cible) cibles = [cmd.cible];
        else if (cmd.classe) cibles = db.eleves.filter((e) => e.classeId === cmd.classe.id);
        else if (cmd.all) cibles = db.eleves;
        if (!cibles.length) { reply("Pour qui dois-je préparer le carnet ? / Pou ki elèv ?"); setPending({ action: "carnet" }); return; }
        const noms = cibles.map((e) => e.nom).join(", ");
        mutate((d) => {}, "Carnets générés (vocal)", noms);
        setCarnetView(cibles);
        setPage("carnets");
        reply(`${cibles.length} carnet(s) scolaire(s) affiché(s), calculé(s) à partir des notes enregistrées localement pour : ${noms}. Page de consultation et d'impression ouverte.`);
        break;
      }
      case "addPaiement": {
        if (!cmd.cible) { reply("Pour quel élève est ce paiement ? / Pou ki elèv ?"); setPending({ action: "addPaiement", montant: cmd.montant || 50, methode: cmd.methode || "espèces" }); return; }
        setPending({ action: "confirmPaiement", cible: cmd.cible, montant: cmd.montant || 50, methode: cmd.methode || "espèces" });
        reply(`Vous demandez d'enregistrer un paiement de ${cmd.montant || 50} USD pour ${cmd.cible.nom} via ${cmd.methode || "espèces"}. Marquer une créance comme payée est une opération financière sensible : confirmez-vous ? Répondez oui ou non. / Eske w konfime peyman an ? Di wi oswa non.`);
        break;
      }
      case "finances": {
        const imp = db.finances.filter((f) => f.statut === "impayé");
        const total = db.finances.filter((f) => f.statut === "payé").reduce((s, f) => s + f.montant, 0);
        reply(`Recettes encaissées : ${total} USD. ${imp.length ? "Impayés : " + imp.map((f) => `${eleve(db, f.eleveId)?.nom} (${f.montant} USD, ${f.libelle})`).join("; ") + "." : "Aucun impayé."}`);
        break;
      }
      case "abonnements": {
        const actifs = db.abonnements.filter((a) => a.statut === "actif").length;
        const bientot = db.abonnements.filter((a) => a.statut !== "actif");
        reply(`${db.abonnements.length} abonnement(s) d'établissement à 20 USD. ${actifs} actif(s). ${bientot.length ? "Attention : " + bientot.map((a) => `${a.etablissement} expire le ${dateFR(a.expiration)}`).join("; ") + ". Une notification de renouvellement leur sera envoyée." : ""}`);
        break;
      }
      case "listeClasse": {
        const c = cmd.classe || db.classes[0];
        const list = db.eleves.filter((e) => e.classeId === c.id);
        reply(`${c.nom} : ${list.length} élève(s) — ${list.map((e) => e.nom).join(", ")}.`);
        break;
      }
      case "stats": {
        const mg = db.eleves.map((e) => moyenne(db, e.id)).filter((m) => m != null);
        reply(`${db.eleves.length} élèves dans ${db.classes.length} classes. Moyenne générale de l'établissement : ${mg.length ? (mg.reduce((s, m) => s + m, 0) / mg.length).toFixed(2) + "/10" : "non disponible"}. ${impayes(db)}`);
        break;
      }
      case "audit": {
        const last = db.audit.slice(0, 4);
        reply(last.length ? "Dernières opérations : " + last.map((a) => `${a.action} (${new Date(a.date).toLocaleTimeString("fr-FR")})`).join("; ") + ". Tout est tracé dans le journal d'audit." : "Le journal d'audit est vide pour l'instant.");
        break;
      }
      case "sync": {
        if (online) { reply("Le système est déjà en ligne, toutes les données sont synchronisées. / Sistèm nan deja an liy."); break; }
        const n = db.syncQueue.length;
        setDb((d) => ({ ...d, syncQueue: [] }));
        reply(n ? `Simulation : ${n} opération(s) locale(s) marquée(s) comme synchronisées. Aucun serveur n'est connecté dans cette démo, la file a simplement été vidée. La vraie synchronisation (envoi, conflits, doublons) se fera dans le backend Django.` : "Connexion rétablie : aucune opération en attente.");
        break;
      }
      default:
        reply("Je n'ai pas compris cette demande. Vous pouvez dire par exemple : « Ajoute yon nouvo elèv nan 7e année », « Konbyen elèv ki gen absans jodi a ? », ou « Prépare les carnets de la 9e année ».");
    }
  }, [db, messages, online, pending, lang, speak]);

  const impayes = (d) => {
    const imp = d.finances.filter((f) => f.statut === "impayé");
    return imp.length ? `${imp.length} paiement(s) restent impayés.` : "Aucun paiement impayé.";
  };

  /* ---------- STT ---------- */
  const startListening = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      push("ai", "La reconnaissance vocale n'est pas disponible dans ce navigateur. Utilisez Chrome ou Edge, ou saisissez votre demande au clavier ci-dessous.", {});
      return;
    }
    if (recRef.current) { try { recRef.current.stop(); } catch (e) {} }
    const rec = new SR();
    rec.lang = lang === "kr" ? "fr-FR" : "fr-FR";
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    endedRef.current = false;
    rec.onstart = () => { setListening(true); setThinking(false); };
    rec.onresult = (ev) => {
      const t = Array.from(ev.results).map((r) => r[0].transcript).join(" ");
      if (ev.results[ev.results.length - 1].isFinal) {
        setListening(false); setThinking(true);
        push("user", t, {});
        setTimeout(() => { setThinking(false); respond(t, true); }, 350);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    try { rec.start(); } catch (e) {}
  };

  const sendText = (t) => { if (t.trim()) { push("user", t, {}); respond(t, false); } };

  const toggleOnline = () => {
    if (!online && db.syncQueue.length) {
      const n = db.syncQueue.length;
      setDb((d) => ({ ...d, syncQueue: [] }));
      push("system", `Reconnexion : ${n} opération(s) locale(s) marquée(s) pour synchronisation (démo : aucun serveur connecté).`, {});
    }
    setOnline(!online);
  };

  /* ---------- UI ---------- */
  const Nav = () => (
    <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-2 py-2 text-sm">
      {[["voice", "Assistant vocal"], ["eleves", "Élèves"], ["absences", "Absences"], ["finances", "Finances"], ["carnets", "Carnets"], ["admin", "Super Admin"], ["audit", "Audit"]].map(([k, l]) => (
        <button key={k} onClick={() => setPage(k)} className={"rounded-lg px-3 py-1.5 font-medium whitespace-nowrap " + (page === k ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100")}>{l}</button>
      ))}
    </nav>
  );

  const Badge = ({ children, color }) => (
    <span className={"rounded-full px-2 py-0.5 text-xs font-semibold " + (color || "bg-slate-100 text-slate-600")}>{children}</span>
  );

  const Card = ({ title, children }) => (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      {title && <h3 className="mb-2 font-semibold text-slate-800">{title}</h3>}
      {children}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900">
      <header className="flex items-center justify-between gap-2 bg-indigo-700 px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 text-lg font-bold">SS</div>
          <div>
            <div className="font-bold leading-tight">SmartSchool</div>
            <div className="text-xs text-indigo-200">{db.etablissement.nom}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge color={online ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}>
            {online ? "● En ligne" : "● Local (hors ligne)"}
          </Badge>
          {!online && db.syncQueue.length > 0 && <Badge color="bg-amber-100 text-amber-800">{db.syncQueue.length} en attente</Badge>}
          <button onClick={toggleOnline} className="rounded-lg bg-white/15 px-3 py-1 text-xs font-semibold hover:bg-white/25">
            {online ? "Passer en local" : "Reconnecter"}
          </button>
        </div>
      </header>
      <Nav />
        <div className="mx-auto max-w-4xl mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
          <strong>DEMO LOKAL — pa yon pwodwi fini :</strong> pa gen backend, pa gen baz done pataje (se localStorage navigatè sa a sèlman), pa gen otantifikasyon ni wòl reyèl, pa gen mòd rezo lokal. Senkronizasyon an se yon simulasyon (anyen pa voye bay okenn sèvè). Peman yo pa kontakte MonCash/NatCash. Rekonèsans kreyòl la sèvi ak motè fransè navigatè a, kidonk transkripsyon kreyòl ka bwose.
        </div>

      <main className="mx-auto max-w-4xl p-4">
        {page === "voice" && (
          <div className="flex flex-col gap-4">
            <Card>
              <div className="flex flex-col items-center gap-3 py-2">
                <button
                  onClick={startListening}
                  className={"relative flex h-24 w-24 items-center justify-center rounded-full text-white transition " + (listening ? "bg-rose-500" : "bg-indigo-600 hover:bg-indigo-700")}
                >
                  {(listening || thinking || speaking) && (
                    <span className={"absolute inset-0 animate-ping rounded-full " + (listening ? "bg-rose-400/50" : thinking ? "bg-amber-400/50" : "bg-indigo-400/50")} />
                  )}
                  <Mic className="h-10 w-10" />
                </button>
                <div className="h-5 text-sm font-medium text-slate-500">
                  {listening ? "🎙 J'écoute… / M ap koute…" : thinking ? "🧠 Je réfléchis… / M ap reflechi…" : speaking ? "🔊 Je parle… / M ap reponn…" : "Appuyez et parlez en français, créole, ou les deux"}
                </div>
                {speaking && <button onClick={() => window.speechSynthesis.cancel()} className="text-xs font-semibold text-rose-600 underline">Arrêter la voix</button>}
                <div className="flex gap-2 text-xs">
                  {[["auto", "Langue auto"], ["fr", "Français"], ["kr", "Kreyòl (via moteur FR)"]].map(([v, l]) => (
                    <button key={v} onClick={() => setLang(v)} className={"rounded-full px-3 py-1 " + (lang === v ? "bg-indigo-100 text-indigo-700 font-semibold" : "bg-slate-100 text-slate-500")}>{l}</button>
                  ))}
                </div>
              </div>
              <ConversationView messages={messages} onSend={sendText} />
              <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
                Mode local de cette démo : les données sont enregistrées sur l'appareil (localStorage) et consultables hors ligne ; le texte fonctionne sans Internet. La reconnaissance vocale du navigateur passe par un service en ligne et n'utilise qu'un moteur français, donc le créole est mal transcrit. Pour une vraie voix 100% locale (français + créole), le backend Django reste à développer avec des moteurs hors ligne (Vosk ou whisper.cpp, Piper) sur le réseau de l'école : cela n'existe pas encore.
              </p>
            </Card>
            <Card title="Exemples de commandes (executées réellement)">
              <div className="flex flex-wrap gap-2 text-xs">
                {["Ajoute yon nouvo elèv nan 7e année", "Konbyen elèv ki gen absans jodi a ?", "Fais le carnet scolaire de Jean Pierre", "Prépare les carnets de la 9e année", "Quel est le meilleur élève ?", "Enregistre un paiement de 20 dollars MonCash pour Wilner Joseph", "Montre les impayés", "Journal d'audit"].map((s) => (
                  <button key={s} onClick={() => sendText(s)} className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-indigo-700 hover:bg-indigo-100">{s}</button>
                ))}
              </div>
            </Card>
          </div>
        )}

        {page === "eleves" && (
          <div className="grid gap-3">
            {db.classes.map((c) => (
              <Card key={c.id} title={c.nom + ` — ${db.eleves.filter((e) => e.classeId === c.id).length} élève(s)`}>
                <div className="grid gap-2">
                  {db.eleves.filter((e) => e.classeId === c.id).map((e) => {
                    const m = moyenne(db, e.id);
                    const abs = db.absences.filter((a) => a.eleveId === e.id).length;
                    const imp = db.finances.filter((f) => f.eleveId === e.id && f.statut === "impayé").length;
                    return (
                      <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                        <div>
                          <div className="font-medium">{e.nom}</div>
                          <div className="text-xs text-slate-500">Né(e) le {dateFR(e.naissance)}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge color={m == null ? "" : m >= 6.5 ? "bg-emerald-100 text-emerald-700" : m >= 5 ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-700"}>
                            {m == null ? "Pas de note" : m.toFixed(2) + "/10"}
                          </Badge>
                          {abs > 0 && <Badge color="bg-rose-100 text-rose-700">{abs} abs/ret.</Badge>}
                          {imp > 0 && <Badge color="bg-amber-100 text-amber-700">{imp} impayé(s)</Badge>}
                          <button onClick={() => { setCarnetView([e]); setPage("carnets"); }} className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700">Carnet</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            ))}
          </div>
        )}

        {page === "absences" && (
          <Card title={`Absences et retards (${db.absences.length})`}>
            <div className="grid gap-2">
              {db.absences.map((a) => (
                <div key={a.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                  <span className="font-medium">{eleve(db, a.eleveId)?.nom || "?"}</span>
                  <span className="flex items-center gap-2 text-sm">
                    <span className="text-slate-500">{dateFR(a.date)}</span>
                    <Badge color={a.type === "absence" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700"}>{a.type}</Badge>
                  </span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {page === "finances" && (
          <Card title="Finances de l'établissement">
            <div className="mb-3 grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-emerald-50 p-3"><div className="text-xs text-emerald-700">Encaissé</div><div className="text-2xl font-bold text-emerald-700">{db.finances.filter((f) => f.statut === "payé").reduce((s, f) => s + f.montant, 0)} USD</div></div>
              <div className="rounded-lg bg-amber-50 p-3"><div className="text-xs text-amber-700">Impayés</div><div className="text-2xl font-bold text-amber-700">{db.finances.filter((f) => f.statut === "impayé").reduce((s, f) => s + f.montant, 0)} USD</div></div>
            </div>
            {db.finances.map((f) => (
              <div key={f.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 mb-2 text-sm">
                <span>{eleve(db, f.eleveId)?.nom} — {f.libelle}</span>
                <span className="flex items-center gap-2"><strong>{f.montant} USD</strong><Badge color={f.statut === "payé" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}>{f.statut}{f.methode ? " · " + f.methode : ""}</Badge></span>
              </div>
            ))}
            <p className="mt-2 text-xs text-slate-500">Modes de paiement configurés : MonCash, NatCash, espèces. (Prototype : aucune transaction réelle n'est déclenchée ; en production l'API MonCash/NatCash est appelée côté serveur avec des clés en variables d'environnement.)</p>
          </Card>
        )}

        {page === "carnets" && (
          <div className="grid gap-4">
            {(carnetView || db.eleves.slice(0, 1)).map((e) => <Carnet key={e.id} db={db} el={e} />)}
            {!carnetView && <p className="text-sm text-slate-500">Demandez à l'assistant : « Fais le carnet de Jean Pierre » ou « Prépare les carnets de la 9e année ».</p>}
          </div>
        )}

        {page === "admin" && (
          <div className="grid gap-3">
            <Card title="Espace Super Administrateur (compte distinct des licences)">
              <p className="text-sm text-slate-600">Cette page est une maquette de l'interface. Dans cette démo il n'y a ni compte ni mot de passe : tout visiteur y a accès. La protection réelle (authentification, rôles, permissions serveur, blocage des licences expirées) se fera dans le backend Django ; ici rien n'est verrouillé.</p>
            </Card>
            {db.abonnements.map((a) => {
              const exp = new Date(a.expiration) < new Date(Date.now() + 30 * 864e5);
              return (
                <Card key={a.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">{a.etablissement}</div>
                      <div className="text-xs text-slate-500">Du {dateFR(a.debut)} au {dateFR(a.expiration)} — {a.tarif} USD/an</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge color={a.statut === "actif" ? (exp ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700") : "bg-rose-100 text-rose-700"}>
                        {exp ? "Expire bientôt" : a.statut}
                      </Badge>
                      {a.statut === "actif"
                        ? <button onClick={() => mutate((d) => { const x = d.abonnements.find((y) => y.id === a.id); x.statut = "suspendu"; }, "Suspension licence", a.etablissement)} className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700">Suspendre</button>
                        : <button onClick={() => mutate((d) => { const x = d.abonnements.find((y) => y.id === a.id); x.statut = "renouvellement en attente de paiement"; }, "Demande de renouvellement", a.etablissement)} className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700">Demander renouvellement (20 USD)</button>}
                    </div>
                  </div>
                  <div className="mt-2 text-xs text-slate-500">Paiements enregistrés : {a.paiements.map((p) => `${p.montant} USD via ${p.methode} (${p.ref})`).join(" · ")}</div>
                  <p className="mt-1 text-xs text-slate-400">Démo : aucun paiement réel n'est déclenché ici ; le renouvellement reste en attente jusqu'à confirmation d'une transaction MonCash/NatCash réelle par le serveur. Une suspension ne supprime jamais les données.</p>
                </Card>
              );
            })}
          </div>
        )}

        {page === "audit" && (
          <Card title={`Journal d'audit (${db.audit.length} opérations)`}>
            {db.audit.length === 0 && <p className="text-sm text-slate-500">Aucune opération tracée pour l'instant. Chaque action vocale ou manuelle est enregistrée ici.</p>}
            {db.audit.map((a) => (
              <div key={a.id} className="border-b border-slate-100 py-2 text-sm">
                <div className="font-medium">{a.action}</div>
                <div className="text-xs text-slate-500">{new Date(a.date).toLocaleString("fr-FR")} — {a.user} — {a.detail}</div>
              </div>
            ))}
          </Card>
        )}
      </main>
      <footer className="px-4 pb-6 pt-2 text-center text-xs text-slate-400">
        Démo locale : données mutées uniquement sur cet appareil, STT/TTS navigateur, file de synchronisation simulée, audit local. Version des données : v{db.version}
      </footer>
    </div>
  );
}

/* ---------- Vue conversation ---------- */
function ConversationView({ messages, onSend }) {
  const [txt, setTxt] = useState("");
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length]);
  return (
    <div className="mt-2">
      <div className="max-h-64 overflow-y-auto rounded-lg bg-slate-50 p-3 text-sm">
        {messages.length === 0 && <p className="text-slate-400">La transcription de la conversation apparaîtra ici (facultative).</p>}
        {messages.map((m) => (
          <div key={m.id} className={"mb-2 max-w-[85%] rounded-xl px-3 py-2 " + (m.role === "user" ? "ml-auto bg-indigo-600 text-white" : m.role === "system" ? "bg-amber-100 text-amber-800" : "bg-white border border-slate-200")}>
            {m.text}
            {m.meta?.lang && <div className="mt-1 text-[10px] opacity-60">langue détectée : {m.meta.lang}</div>}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); onSend(txt); setTxt(""); }}>
        <input value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Ou écrivez votre demande (français ou créole)…" className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500" />
        <button className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">Envoyer</button>
      </form>
    </div>
  );
}

/* ---------- Carnet scolaire imprimable ---------- */
function Carnet({ db, el }) {
  const cls = nomClasse(db, el.classeId);
  const ns = db.notes.filter((n) => n.eleveId === el.id);
  const m = moyenne(db, el.id);
  const abs = db.absences.filter((a) => a.eleveId === el.id && a.type === "absence").length;
  const ret = db.absences.filter((a) => a.eleveId === el.id && a.type === "retard").length;
  return (
    <div className="rounded-xl border-2 border-indigo-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between border-b-2 border-indigo-100 pb-2">
        <div>
          <div className="text-lg font-bold text-indigo-800">Carnet Scolaire</div>
          <div className="text-xs text-slate-500">{db.etablissement.nom} — Année 2026-2027 — {cls}</div>
        </div>
        <button onClick={() => window.print()} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700">Imprimer / PDF</button>
      </div>
      <div className="mb-3 text-sm"><strong>{el.nom}</strong> — né(e) le {dateFR(el.naissance)}</div>
      <table className="w-full text-sm">
        <thead><tr className="bg-slate-50 text-left text-xs text-slate-500"><th className="p-2">Matière</th><th className="p-2">Période</th><th className="p-2">Note</th></tr></thead>
        <tbody>
          {ns.length === 0 && <tr><td className="p-2 text-slate-400" colSpan="3">Aucune note enregistrée</td></tr>}
          {ns.map((n) => (
            <tr key={n.id} className="border-b border-slate-100">
              <td className="p-2">{(db.matieres.find((mt) => mt.id === n.matiereId) || {}).nom}</td>
              <td className="p-2">{n.periode}</td>
              <td className="p-2 font-semibold">{n.valeur}/10</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex flex-wrap gap-3 text-sm">
        <div className="rounded-lg bg-indigo-50 px-3 py-2"><span className="text-xs text-slate-500">Moyenne </span><strong>{m == null ? "—" : m.toFixed(2) + "/10"}</strong></div>
        <div className="rounded-lg bg-indigo-50 px-3 py-2"><span className="text-xs text-slate-500">Appréciation </span><strong>{m == null ? "—" : appreciation(m)}</strong></div>
        <div className="rounded-lg bg-rose-50 px-3 py-2"><span className="text-xs text-slate-500">Absences </span><strong>{abs}</strong> · <span className="text-xs text-slate-500">Retards </span><strong>{ret}</strong></div>
      </div>
      <p className="mt-2 text-xs text-slate-400">Démo : moyenne simple sur 10, sans coefficients ni périodes pondérées, avec une échelle d'appréciation par défaut. Les règles réelles de l'établissement (coefficients, barème sur 100, appréciations configurables) et la génération de vrais PDF se feront dans le backend Django.</p>
    </div>
  );
}
