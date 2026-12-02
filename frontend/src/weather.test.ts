import assert from "node:assert/strict";
import { test } from "node:test";
import type { HomeAssistant } from "./types.ts";
import { limitEffects, weatherActive, weatherEntity, weatherState } from "./weather.ts";

function hassWith(state: string, attributes: Record<string, unknown> = {}): HomeAssistant {
  return {
    language: "de",
    connection: {} as HomeAssistant["connection"],
    callWS: async () => undefined as never,
    callService: async () => undefined,
    areas: {},
    devices: {},
    entities: {},
    states: {
      "weather.zuhause": { entity_id: "weather.zuhause", state, attributes },
      "weather.arbeit": { entity_id: "weather.arbeit", state: "sunny", attributes: {} },
    },
  };
}

test("the preferred weather entity wins, otherwise the first one by id", () => {
  assert.equal(weatherEntity(hassWith("sunny")), "weather.arbeit");
  assert.equal(weatherEntity(hassWith("sunny"), "weather.zuhause"), "weather.zuhause");
  assert.equal(weatherEntity(hassWith("sunny"), "weather.missing"), "weather.arbeit");
});

test("conditions map to rain, snow, fog, cloud and lightning; attributes refine cloud and wind", () => {
  const pouring = weatherState(hassWith("pouring"), "weather.zuhause")!;
  assert.equal(pouring.rain, 1);
  assert.equal(pouring.cloud, 1);
  assert.equal(pouring.lightning, false);

  const storm = weatherState(hassWith("lightning-rainy", { cloud_coverage: 60, wind_speed: 10, wind_speed_unit: "m/s" }), "weather.zuhause")!;
  assert.equal(storm.lightning, true);
  assert.equal(storm.cloud, 0.6);
  assert.equal(storm.wind, 0.6);

  const snow = weatherState(hassWith("snowy"), "weather.zuhause")!;
  assert.equal(snow.snow, 0.8);
  assert.equal(snow.rain, 0);

  assert.equal(weatherState(hassWith("unavailable"), "weather.zuhause"), null);
  assert.equal(weatherState(hassWith("sunny"), null), null);
  assert.equal(weatherActive(weatherState(hassWith("sunny"), "weather.zuhause")), false);
  assert.equal(weatherActive(weatherState(hassWith("fog"), "weather.zuhause")), true);
});

test("only the chosen effects stay; by default everything but fog", () => {
  const foggy = weatherState(hassWith("fog"), "weather.zuhause")!;
  const limited = limitEffects(foggy, null);
  assert.equal(limited.fog, 0);
  assert.equal(limited.cloud, 0.6);
  assert.equal(limited.sky, true);
  const only = limitEffects({ ...foggy, rain: 1, lightning: true }, ["fog"]);
  assert.deepEqual([only.fog, only.rain, only.cloud, only.lightning, only.sky], [1, 0, 0, false, false]);
});

test("a weather station's rain: sensor on/off, rain rate in mm/h or in/h (D407)", async () => {
  const { stationRain } = await import("./weather.ts");
  const hass = (states: Record<string, { state: string; attributes?: Record<string, unknown> }>) =>
    ({ states: Object.fromEntries(Object.entries(states).map(([id, s]) => [id, { entity_id: id, state: s.state, attributes: s.attributes ?? {} }])) }) as never;
  assert.equal(stationRain(hass({ "binary_sensor.regen": { state: "on" } }), "binary_sensor.regen"), 0.6);
  assert.equal(stationRain(hass({ "binary_sensor.regen": { state: "off" } }), "binary_sensor.regen"), 0);
  assert.equal(stationRain(hass({ "sensor.rate": { state: "0.05", attributes: { unit_of_measurement: "mm/h" } } }), "sensor.rate"), 0);
  assert.ok(stationRain(hass({ "sensor.rate": { state: "0.2", attributes: { unit_of_measurement: "in/h" } } }), "sensor.rate")! > 0.5);
  assert.equal(stationRain(hass({}), "sensor.weg"), null);
});

test("a weather station's wind: speed and bearing from sensors or compass", async () => {
  const { stationWindSpeed, stationWindBearing, parseWindBearing, isWindSpeedSource, isWindBearingSource } = await import("./weather.ts");
  const hass = (states: Record<string, { state: string; attributes?: Record<string, unknown> }>) =>
    ({ states: Object.fromEntries(Object.entries(states).map(([id, s]) => [id, { entity_id: id, state: s.state, attributes: s.attributes ?? {} }])) }) as never;

  // speed
  assert.equal(stationWindSpeed(hass({ "sensor.wind": { state: "30", attributes: { unit_of_measurement: "km/h" } } }), "sensor.wind"), 0.5);
  assert.equal(stationWindSpeed(hass({ "sensor.wind_ms": { state: "10", attributes: { unit_of_measurement: "m/s" } } }), "sensor.wind_ms"), 0.6);
  assert.equal(stationWindSpeed(hass({ "sensor.wind_max": { state: "60", attributes: { unit_of_measurement: "km/h" } } }), "sensor.wind_max"), 1);
  assert.ok(Math.abs(stationWindSpeed(hass({ "sensor.wind_mph": { state: "37.28", attributes: { unit_of_measurement: "mph" } } }), "sensor.wind_mph")! - 1) < 1e-3);
  assert.equal(stationWindSpeed(hass({ "sensor.wind_unavail": { state: "unavailable" } }), "sensor.wind_unavail"), null);

  // bearing
  assert.equal(parseWindBearing(180), 180);
  assert.equal(parseWindBearing("270"), 270);
  assert.equal(parseWindBearing("N"), 0);
  assert.equal(parseWindBearing("SE"), 135);
  assert.equal(parseWindBearing("wsw"), 247.5);
  assert.equal(parseWindBearing("unknown"), null);
  assert.equal(stationWindBearing(hass({ "sensor.dir": { state: "90", attributes: { unit_of_measurement: "°" } } }), "sensor.dir"), 90);
  assert.equal(stationWindBearing(hass({ "sensor.dir": { state: "NW" } }), "sensor.dir"), 315);

  // source detection
  const h = hass({
    "sensor.station_wind_speed": { state: "15", attributes: { device_class: "wind_speed" } },
    "sensor.my_speed": { state: "15", attributes: { unit_of_measurement: "m/s" } },
    "sensor.station_wind_dir": { state: "180", attributes: { device_class: "wind_direction" } },
    "sensor.windrichtung": { state: "180", attributes: { unit_of_measurement: "°" } },
    "sensor.temp": { state: "20", attributes: { device_class: "temperature" } },
  });
  assert.equal(isWindSpeedSource(h, "sensor.station_wind_speed"), true);
  assert.equal(isWindSpeedSource(h, "sensor.my_speed"), true);
  assert.equal(isWindSpeedSource(h, "sensor.temp"), false);
  assert.equal(isWindBearingSource(h, "sensor.station_wind_dir"), true);
  assert.equal(isWindBearingSource(h, "sensor.windrichtung"), true);
  assert.equal(isWindBearingSource(h, "sensor.temp"), false);
});

test("a weather station's illuminance: lux, w/m2, fc to normalized 0..1 factor", async () => {
  const { stationIlluminance, isIlluminanceSource, weatherState } = await import("./weather.ts");
  const hass = (states: Record<string, { state: string; attributes?: Record<string, unknown> }>) =>
    ({ states: Object.fromEntries(Object.entries(states).map(([id, s]) => [id, { entity_id: id, state: s.state, attributes: s.attributes ?? {} }])) }) as never;

  assert.equal(stationIlluminance(hass({ "sensor.lux": { state: "0", attributes: { unit_of_measurement: "lx" } } }), "sensor.lux"), 0);
  assert.equal(stationIlluminance(hass({ "sensor.lux": { state: "2", attributes: { unit_of_measurement: "lx" } } }), "sensor.lux"), 0);
  assert.ok(stationIlluminance(hass({ "sensor.lux": { state: "300", attributes: { unit_of_measurement: "lx" } } }), "sensor.lux")! > 0.4);
  assert.equal(stationIlluminance(hass({ "sensor.lux": { state: "30000", attributes: { unit_of_measurement: "lx" } } }), "sensor.lux"), 1);
  assert.equal(stationIlluminance(hass({ "sensor.lux": { state: "80000", attributes: { unit_of_measurement: "lx" } } }), "sensor.lux"), 1);
  // w/m2 conversion (approx 126.7 lx per w/m2)
  assert.ok(stationIlluminance(hass({ "sensor.rad": { state: "300", attributes: { unit_of_measurement: "w/m²" } } }), "sensor.rad")! > 0.95);
  // unavailable
  assert.equal(stationIlluminance(hass({ "sensor.bad": { state: "unavailable" } }), "sensor.bad"), null);

  // detection
  const h = hass({
    "sensor.station_lux": { state: "500", attributes: { device_class: "illuminance" } },
    "sensor.solar_rad": { state: "200", attributes: { unit_of_measurement: "w/m²" } },
    "sensor.outdoor_illuminance": { state: "1000", attributes: {} },
    "sensor.temp": { state: "20", attributes: { device_class: "temperature" } },
  });
  assert.equal(isIlluminanceSource(h, "sensor.station_lux"), true);
  assert.equal(isIlluminanceSource(h, "sensor.solar_rad"), true);
  assert.equal(isIlluminanceSource(h, "sensor.outdoor_illuminance"), true);
  assert.equal(isIlluminanceSource(h, "sensor.temp"), false);

  // weatherState integration
  const hW = hass({
    "weather.home": { state: "sunny", attributes: {} },
    "sensor.station_lux": { state: "10000", attributes: { unit_of_measurement: "lx" } },
  });
  const ws = weatherState(hW, "weather.home", null, null, null, "sensor.station_lux");
  assert.ok(ws?.illuminance && ws.illuminance > 0.8);
});

test("weather station furniture helper and compass labels", async () => {
  const { compassLabel } = await import("./weather.ts");
  const { isWeatherStation } = await import("./model.ts");

  assert.equal(compassLabel(0), "N");
  assert.equal(compassLabel(90), "E");
  assert.equal(compassLabel(180), "S");
  assert.equal(compassLabel(247.5), "WSW");
  assert.equal(compassLabel(360), "N");

  assert.equal(isWeatherStation("pack:home_garden:weather_station_pole"), true);
  assert.equal(isWeatherStation("pack:home_garden:weather_station_wall"), true);
  assert.equal(isWeatherStation("sofa"), false);
});

test("weather station siblings auto-discovery by device_id", async () => {
  const { weatherStationSiblings } = await import("./weather.ts");
  const states: Record<string, { entity_id: string; state: string; attributes: Record<string, unknown> }> = {
    "sensor.ws_wind_speed": { entity_id: "sensor.ws_wind_speed", state: "6.7", attributes: { device_class: "wind_speed", unit_of_measurement: "km/h" } },
    "sensor.ws_wind_gust": { entity_id: "sensor.ws_wind_gust", state: "8.0", attributes: { device_class: "wind_speed", unit_of_measurement: "km/h" } },
    "sensor.ws_wind_dir": { entity_id: "sensor.ws_wind_dir", state: "337", attributes: { device_class: "wind_direction", unit_of_measurement: "°" } },
    "sensor.ws_lux": { entity_id: "sensor.ws_lux", state: "11025", attributes: { device_class: "illuminance", unit_of_measurement: "lx" } },
    "sensor.ws_solar": { entity_id: "sensor.ws_solar", state: "105", attributes: { device_class: "irradiance", unit_of_measurement: "W/m²" } },
    "sensor.ws_uv": { entity_id: "sensor.ws_uv", state: "1", attributes: { friendly_name: "Indice UV" } },
    "sensor.ws_rain_rate": { entity_id: "sensor.ws_rain_rate", state: "0.02", attributes: { device_class: "precipitation_intensity", unit_of_measurement: "mm/h" } },
    "sensor.ws_rain_total": { entity_id: "sensor.ws_rain_total", state: "347.6", attributes: { device_class: "precipitation", unit_of_measurement: "mm" } },
    "sensor.ws_temp": { entity_id: "sensor.ws_temp", state: "9.8", attributes: { device_class: "temperature", unit_of_measurement: "°C" } },
    "sensor.ws_humidity": { entity_id: "sensor.ws_humidity", state: "51", attributes: { device_class: "humidity", unit_of_measurement: "%" } },
  };
  const entities = Object.fromEntries(Object.keys(states).map((id) => [id, { entity_id: id, device_id: "dev_ws" }]));
  const hass = { states, entities } as never;

  const sib = weatherStationSiblings(hass, ["sensor.ws_wind_speed"]);
  assert.equal(sib.temp, "sensor.ws_temp");
  assert.equal(sib.humidity, "sensor.ws_humidity");
  assert.equal(sib.windSpeed, "sensor.ws_wind_speed");
  assert.equal(sib.windGust, "sensor.ws_wind_gust");
  assert.equal(sib.windBearing, "sensor.ws_wind_dir");
  assert.equal(sib.rainRate, "sensor.ws_rain_rate");
  assert.equal(sib.rainTotal, "sensor.ws_rain_total");
  assert.equal(sib.illuminance, "sensor.ws_lux");
  assert.equal(sib.solarRadiation, "sensor.ws_solar");
  assert.equal(sib.uvIndex, "sensor.ws_uv");
});
