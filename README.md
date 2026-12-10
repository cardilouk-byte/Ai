# SmartSchool — Assistant vocal FR/Kreyòl

Prototype React fonctionnel d'assistant vocal de gestion scolaire (SmartSchool / Archive Scolaire).

Voir `smartschool-voice/src/App.jsx`.

## Lancer

```bash
npm create vite@latest smartschool-voice -- --template react
cd smartschool-voice && npm install react-router-dom
# remplacer src/App.jsx par celui de ce dépôt, puis :
npm run dev
```

Chrome ou Edge requis pour la reconnaissance vocale.

## Fonctionnalités

- Assistant vocal réel (Web Speech API), français / créole haïtien / mixte, mémoire contextuelle
- Commandes exécutées réellement : élèves, absences, notes et moyennes, carnets scolaires imprimables, paiements MonCash/NatCash, abonnements 20 USD, audit
- Mode en ligne / local avec file de synchronisation hors ligne
- Données persistantes localement (localStorage)
- Espace Super Administrateur distinct des licences
