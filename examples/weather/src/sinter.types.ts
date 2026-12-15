// What the open-meteo API returns, as far as the page reads it

/** One match of the geocoder (geocoding-api.open-meteo.com/v1/search) */
export interface Place {
  name: string;
  country?: string;
  latitude: number;
  longitude: number;
}

/** A position from the browser's geolocation, shown as "Current Location" */
export interface Here {
  latitude: number;
  longitude: number;
}

/** The forecast (api.open-meteo.com/v1/forecast) */
export interface Weather {
  current: {
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    wind_speed_10m: number;
    wind_direction_10m: number;
    pressure_msl?: number;
    surface_pressure?: number;
    cloud_cover: number;
    weather_code: number;
    is_day?: number;
  };
  daily: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    weather_code: number[];
    sunrise?: string[];
    sunset?: string[];
    rain_sum?: number[];
    uv_index_max?: number[];
    precipitation_probability_max?: number[];
  };
}

/** One day of the forecast, as the list shows it */
export interface Day {
  date: string;
  high: number;
  low: number;
  code: number;
  sunrise?: string;
  sunset?: string;
  rain?: number;
  uv?: number;
  precipitation?: number;
}
