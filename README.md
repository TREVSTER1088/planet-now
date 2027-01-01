# Planet Now

Public data from around the world, collected into one dashboard: traffic cameras, earthquakes, aircraft, ships, trains, air quality, weather alerts, red light violations and more.

![The dashboard in dark mode](docs/dashboard.png)

It reads 22 public sources. None of them needs an account or an API key, and the server has no npm dependencies.

## Run it

You need [Node.js](https://nodejs.org/) 22.13 or newer and an internet connection.

```
npm start
```

Then open http://127.0.0.1:4173. There is nothing to install first. The panels fill in as the sources answer.

| Setting | Default | What it does |
| --- | --- | --- |
| `PORT` | `4173` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATA_DIR` | `~/.planet-now` | Where the database is kept |

## How it works

1. `src/scheduler.js` asks each source for data at its own pace, from every 20 seconds (the space station) to every 6 hours (camera lists). If a source fails, its last good answer stays on screen and the error is shown in the sources table.
2. `src/store.js` keeps the latest answer from each source in SQLite, plus 7 days of history for the charts.
3. `src/app.js` serves the page and a small JSON API, and tells open pages about new data through server-sent events.
4. `public/` is plain HTML, CSS and JavaScript modules, with no build step. The map is MapLibre.

| Endpoint | Returns |
| --- | --- |
| `/api/sources` | Every source, its state and its current figures |
| `/api/data/:id` | The latest data from one source |
| `/api/history?source=&metric=&hours=` | One figure over time |
| `/api/events` | A live stream of updates |

## Sources

| Data | Place | Publisher | Checked every |
| --- | --- | --- | --- |
| Earthquakes | Worldwide | [U.S. Geological Survey](https://earthquake.usgs.gov/) | 2 min |
| Aircraft | Worldwide | [The OpenSky Network](https://opensky-network.org/) | 15 min |
| Natural events | Worldwide | [NASA EONET](https://eonet.gsfc.nasa.gov/) | 30 min |
| Air quality | 12 cities | [Open-Meteo / CAMS](https://open-meteo.com/) | 30 min |
| Space weather | Worldwide | [NOAA Space Weather Prediction Center](https://www.swpc.noaa.gov/) | 10 min |
| Space station position | Orbit | [Where the ISS at?](https://wheretheiss.at/) | 20 s |
| Rocket launches | Worldwide | [The Space Devs](https://thespacedevs.com/) | 30 min |
| Ships | Baltic Sea | [Fintraffic / digitraffic.fi](https://www.digitraffic.fi/en/marine-traffic/) | 2 min |
| Trains | Finland | [Fintraffic / digitraffic.fi](https://www.digitraffic.fi/en/railway-traffic/) | 1 min |
| Weather alerts | United States | [National Weather Service](https://www.weather.gov/) | 5 min |
| Electricity carbon intensity | Great Britain | [National Energy System Operator](https://carbonintensity.org.uk/) | 10 min |
| Red light violations | Chicago | [City of Chicago](https://data.cityofchicago.org/Transportation/Red-Light-Camera-Violations/spqx-js37) | 6 h |
| Shared bikes | New York | [Citi Bike](https://citibikenyc.com/system-data) | 2 min |
| Road disruptions | London | [Transport for London](https://tfl.gov.uk/info-for/open-data-users/) | 5 min |
| Fire calls | Seattle | [City of Seattle](https://data.seattle.gov/Public-Safety/Seattle-Real-Time-Fire-911-Calls/kzjm-xkqj) | 5 min |
| Traffic cameras | London | [Transport for London](https://tfl.gov.uk/info-for/open-data-users/) | 6 h |
| Traffic cameras | New York | [NYC Department of Transportation](https://webcams.nyctmc.org/) | 6 h |
| Traffic cameras | Los Angeles | [Caltrans](https://cwwp2.dot.ca.gov/) | 6 h |
| Traffic cameras | Hong Kong | [Hong Kong Transport Department](https://data.gov.hk/en/) | 6 h |
| Traffic cameras | Singapore | [Land Transport Authority](https://data.gov.sg/) | 2 min |
| Traffic cameras | Finland | [Fintraffic / digitraffic.fi](https://www.digitraffic.fi/en/) | 6 h |
| Traffic cameras | New Zealand | [NZ Transport Agency Waka Kotahi](https://trafficnz.info/) | 6 h |

The data belongs to its publishers, and each has its own terms of use. Map tiles are from [OpenFreeMap](https://openfreemap.org/), with data from OpenStreetMap contributors.

## Good to know

- **The red light figure is an average, not a live count.** I found no city that publishes red light violations as they happen. Chicago publishes daily totals about two weeks late, so the dashboard takes the last 28 days of them and works out the average for 10 minutes. The page says so next to the number.
- Aircraft update every 15 minutes because OpenSky limits requests made without an account.
- Camera pictures load straight from each road agency. When a camera is down, the agency may send a placeholder picture, and not all of those can be detected.
- Seattle's fire calls come with street addresses. This project never requests them.
- The map library, font and map tiles load from unpkg and OpenFreeMap, so the page needs a connection even though the server runs locally.

## Add a source

A source is an object with a `collect` function. Put it in a file in `src/sources/` and add it to the list in `src/sources/index.js`:

```js
export const example = {
  id: 'example',
  name: 'Example',
  place: 'Worldwide',
  publisher: 'Example Agency',
  home: 'https://example.org/',
  every: 5 * 60_000,
  async collect() {
    const data = { items: [] }; // fetch and tidy the data here
    return { metrics: { count: data.items.length }, data };
  },
};
```

It then appears in the sources table and the API, and its numbers are kept as history. To show it in a panel or on the map, add that to `public/app.js` or `public/map.js`.

## Tests

```
npm test
```

The tests use saved sample data and a local server, so they don't call the real sources.
