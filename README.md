# Easy Route

A very simple web app that helps older people get directions in **Malaysia and Singapore**.
Type where you want to go, even a short or incomplete address, check that it is the right place, then tap one big button to start navigation in Google Maps (or Waze).

## How it works

1. **Type** an address, road, building or postcode. Short forms are fine:
   `Blk 123 Ang Mo Kio Ave 6 #05-123` · `12 Jln Ampang KL` · `No. 5, Jln SS 2/24, 47300 PJ` · `Sg Buloh` · `680153` · `TTSH`
   **Malaysian addresses skip the map lookup and open Google Maps directly**, because Google's Malaysian address data (house numbers, tamans, lots) is far more complete than OpenStreetMap's. The text is rewritten the way Google reads it best: a comma after the house number, street and area separated, and the **state worked out from the postcode** (83xxx is Johor, 50xxx is Kuala Lumpur...). Without the state, Google misread `5, Jalan Maju 6, Taman Maju 83000` as house "6".
   Singapore and unclear addresses continue with steps 2 and 3.
2. **Tap the right place** from a short list. Each entry shows the area and country, so look-alike names (for example *Taman Desa* in three different states) are easy to tell apart.
3. **Check the map, then start navigation.** The map button opens Google Maps with directions from the user's current location. Choose Drive, Walk or Bus / Train first. Waze is offered for driving.

Nothing starts navigating until the user has confirmed the place.

### What it understands

| Typed | Understood as |
|---|---|
| `Jln`, `Tmn`, `Kg`, `Lor`, `Lbh`, `Pers`, `Bkt` | Jalan, Taman, Kampung, Lorong, Lebuh, Persiaran, Bukit |
| `Rd`, `Ave`, `St`, `Dr`, `Cres`, `Hts`, `Ctr` | Road, Avenue, Street, Drive, Crescent, Heights, Centre (`St` and `Dr` are handled in context: *St Andrew's* stays Saint, *Dr Tan Clinic* stays a doctor) |
| `Blk 501`, `Bedok North St 3 Blk 501` | HDB block number moved in front: `501 Bedok North Street 3` |
| `#05-123`, `Unit 12-4`, `Level 3`, `Lot 55` | Removed, since they stop searches matching and don't affect the route |
| `No. 12`, `near`, `opp` | Tidied up |
| `KL`, `PJ`, `JB`, `AMK`, `CCK`, `TPY`, `Sg Buloh`, `Bt Merah` | Kuala Lumpur, Petaling Jaya, Johor Bahru, Ang Mo Kio... |
| 6-digit number | Singapore postcode, searched on its own because it identifies one building |
| 5-digit number | Malaysian postcode |
| `TTSH`, `SGH`, `NUH`, `KKH`, `CGH`, `HKL`, `UMMC`, `KLIA` | Well-known hospitals and airports |

The country is worked out from the text (postcode length, place names, `Blk`, `HDB`...). If it's unclear, both countries are searched.

If the exact address isn't found, it searches again with less detail: first without the house number, then from the street name, then the town or postcode. When that happens the app says so, so the user can check before leaving. If nothing is found, there's a one-tap link to let Google Maps search the same text.

### Elder-friendly details

- Large text, 56px+ tap targets, high contrast, and a 3-step text size control
- English, 中文 and Bahasa Melayu
- One task per screen, with a plain-language message for every error
- Recently visited places are listed for one-tap reuse (stored on the device only)
- Works with screen readers (labelled controls, live status announcements, focus moves to results)

## Run it

No build step and no API keys.

```bash
npm start        # serves http://localhost:8080
npm test         # unit tests for the address normaliser (Node 21+)
```

Or open `index.html` through any static web server. To publish it, turn on **GitHub Pages** for this repository (Settings → Pages → Deploy from branch → `main` / root). Elders can then open the link on their phone and add it to the home screen.

## Project layout

```
index.html            page
css/styles.css        styles
js/normalizer.js      turns messy input into ordered search queries (pure, unit-tested)
js/geocoder.js        OpenStreetMap Nominatim lookup, rate limiting, result clean-up
js/i18n.js            English / Chinese / Malay text
js/app.js             UI
tests/                node:test unit tests
scripts/serve.js      tiny local web server
```

## Data and privacy

- Malaysian addresses are not looked up by this app at all: the cleaned-up text is handed to Google Maps when the user taps the button (or when it opens automatically).
- Singapore and unclear addresses are looked up with [OpenStreetMap Nominatim](https://nominatim.org/) (free, no key), restricted to Malaysia and Singapore. Requests are spaced at least 1.1 seconds apart to respect the [usage policy](https://operations.osmfoundation.org/policies/nominatim/).
- If the user allows location, a coarse area (rounded to about 11 km) is sent so nearby matches rank first. Location is optional; search works without it.
- Recent places and settings are stored in the browser's `localStorage`, never on a server.
- Map preview © OpenStreetMap contributors.

## Known limits

- OpenStreetMap is thorough in Singapore but patchier for individual Malaysian house numbers and lot numbers. Those searches often fall back to the street, and the app warns when it does.
- Nominatim's public server is meant for light use. If this app gets heavy traffic, switch `ENDPOINT` in `js/geocoder.js` to a self-hosted Nominatim or a commercial geocoder.
- Singapore's official OneMap geocoder would be more precise for SG addresses, but it now requires an API token, which can't be kept secret in a static page. It could be added behind a small proxy.
- Navigation itself is done by Google Maps or Waze. This app finds and confirms the destination.
