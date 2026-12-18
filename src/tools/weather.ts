// Open-Meteo weather (free, no key).

const CODES: Record<number, string> = {
  0: 'clear sky',
  1: 'mainly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'rime fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'heavy drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  80: 'rain showers',
  81: 'heavy showers',
  82: 'violent showers',
  95: 'thunderstorm',
  96: 'thunderstorm with hail',
  99: 'severe thunderstorm with hail'
}

const geoCache = new Map<string, { name: string; country: string; lat: number; lon: number }>()

export async function geocode(city: string, fetchImpl: typeof fetch = fetch) {
  const key = city.trim().toLowerCase()
  const hit = geoCache.get(key)
  if (hit) return hit
  const res = await fetchImpl(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city.trim())}&count=1&language=en&format=json`
  )
  if (!res.ok) throw new Error(`geocoding failed (${res.status})`)
  const data = (await res.json()) as { results?: { name: string; country: string; latitude: number; longitude: number }[] }
  const r = data.results?.[0]
  if (!r) throw new Error(`city not found: ${city}`)
  const out = { name: r.name, country: r.country, lat: r.latitude, lon: r.longitude }
  geoCache.set(key, out)
  return out
}

export async function getWeather(city: string, fetchImpl: typeof fetch = fetch) {
  const g = await geocode(city, fetchImpl)
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${g.lat}&longitude=${g.lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day' +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=1'
  const res = await fetchImpl(url)
  if (!res.ok) throw new Error(`weather failed (${res.status})`)
  const d = (await res.json()) as {
    current: Record<string, number>
    daily: Record<string, number[]>
  }
  return {
    ok: true,
    location: `${g.name}, ${g.country}`,
    now: {
      temperature_c: d.current.temperature_2m,
      feels_like_c: d.current.apparent_temperature,
      humidity: d.current.relative_humidity_2m,
      wind_kmh: d.current.wind_speed_10m,
      condition: CODES[d.current.weather_code] ?? `code ${d.current.weather_code}`
    },
    today: {
      high_c: d.daily.temperature_2m_max?.[0],
      low_c: d.daily.temperature_2m_min?.[0],
      rain_chance: d.daily.precipitation_probability_max?.[0],
      condition: CODES[d.daily.weather_code?.[0]] ?? ''
    }
  }
}
