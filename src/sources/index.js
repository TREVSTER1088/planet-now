import { cameraSources } from './cameras.js';
import { chicagoRedLights, cityBikes, londonRoads, seattleFire } from './cities.js';
import { aircraft, launches, ships, spaceStation, trains } from './movement.js';
import { airQuality, earthquakes, naturalEvents, spaceWeather, ukCarbon, usWeatherAlerts } from './planet.js';

// To add a source, write an object with these fields and list it here:
//   id, name, place, publisher, home   what it is and who to credit
//   every                              milliseconds between calls
//   collect()                          returns { metrics: { name: number }, data: anything }
// The scheduler, history, health table and API then work without other changes.
export const sources = [
  earthquakes,
  aircraft,
  ...cameraSources,
  chicagoRedLights,
  spaceStation,
  naturalEvents,
  ships,
  trains,
  cityBikes,
  airQuality,
  spaceWeather,
  ukCarbon,
  usWeatherAlerts,
  londonRoads,
  seattleFire,
  launches,
];
