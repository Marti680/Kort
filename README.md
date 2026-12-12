# Naturkort

Mit eget kort over dronezoner, friluftsdata (GeoFA, samme kilde som udinaturen.dk), offentlige arealer og egne steder.

## Filer
- `index.html`, `style.css`, `app.js` – selve appen
- `config.js` – Supabase-nøgler, Dataforsyningen-token og WMS-lag
- `supabase.sql` – database til synk (køres én gang)
- `manifest.webmanifest`, `icon-*.png` – så den kan lægges på hjemmeskærmen

## Opsætning
1. **GitHub Pages:** Læg filerne i et repo → Settings → Pages → Branch `main` / root. Adressen bliver `https://<brugernavn>.github.io/<repo>/`.
2. **Supabase:** Opret et projekt → SQL Editor → kør `supabase.sql`. Kopiér Project URL og anon key til `config.js`.
   Under Authentication → URL Configuration: sæt Site URL til GitHub Pages-adressen.
   (Valgfrit: Authentication → Providers → Email → slå "Confirm email" fra, så kontoen virker med det samme.)
3. **Dataforsyningen (valgfrit):** Opret token på dataforsyningen.dk og sæt `dfToken` i `config.js`. Så kommer danske skærmkort, luftfoto, skyggekort og præcise adresser.
4. **iPhone:** Åbn adressen i Safari → Del → "Føj til hjemmeskærm".

## Datakilder
- Dronezoner: Trafikstyrelsen (GeoJSON, faste URL'er, opdateres løbende). Til personlig brug. Hentes og gemmes lokalt, opdateres efter 7 dage.
- Friluftsdata: GeoFA / GeoDanmark (ruter, faciliteter, friluftsarealer), kun offentligt tilgængelige objekter.
- Baggrundskort: OpenStreetMap, OpenTopoMap, Esri World Imagery (+ Klimadatastyrelsen med token).
- Adresser/søgning: Nominatim (OpenStreetMap), eller Dataforsyningen med token.
