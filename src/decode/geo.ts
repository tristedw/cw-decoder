import { countryOf } from './prefix';

// Rough centre of each country in the prefix table, latitude and longitude
// in degrees (east and north positive) plus the continent. Good enough for
// beam headings and distances, not for anything precise.
type Spot = [number, number, string];

const PLACES: Record<string, Spot> = {
  'Aland Is': [60.2, 20.0, 'EU'], Alaska: [61.4, -149.9, 'NA'], Albania: [41.2, 20.0, 'EU'],
  Algeria: [28.0, 2.6, 'AF'], 'American Samoa': [-14.3, -170.7, 'OC'], Andorra: [42.5, 1.5, 'EU'],
  Angola: [-12.3, 17.5, 'AF'], Anguilla: [18.2, -63.1, 'NA'], Antarctica: [-77.8, 166.7, 'SA'],
  Antigua: [17.1, -61.8, 'NA'], Argentina: [-34.6, -58.4, 'SA'], Armenia: [40.2, 44.5, 'AS'],
  Aruba: [12.5, -70.0, 'SA'], Ascension: [-7.9, -14.4, 'AF'], 'Asiatic Russia': [55.0, 83.0, 'AS'],
  Australia: [-25.0, 134.0, 'OC'], Austria: [47.5, 14.5, 'EU'], Azerbaijan: [40.4, 49.9, 'AS'],
  Azores: [38.7, -27.2, 'EU'], BVI: [18.4, -64.6, 'NA'], Bahamas: [25.0, -77.4, 'NA'],
  Bahrain: [26.0, 50.6, 'AS'], 'Balearic Is': [39.6, 2.9, 'EU'], Barbados: [13.2, -59.5, 'NA'],
  Belarus: [53.9, 27.6, 'EU'], Belgium: [50.8, 4.4, 'EU'], Belize: [17.3, -88.8, 'NA'],
  Benin: [6.5, 2.6, 'AF'], Bermuda: [32.3, -64.8, 'NA'], Bolivia: [-16.5, -68.1, 'SA'],
  Bonaire: [12.2, -68.3, 'SA'], Bosnia: [43.9, 18.4, 'EU'], Botswana: [-24.7, 25.9, 'AF'],
  Brazil: [-15.8, -47.9, 'SA'], Bulgaria: [42.7, 23.3, 'EU'], Cameroon: [3.9, 11.5, 'AF'],
  Canada: [50.0, -95.0, 'NA'], 'Canary Is': [28.3, -15.6, 'AF'], 'Cape Verde': [15.0, -23.5, 'AF'],
  'Cayman Is': [19.3, -81.4, 'NA'], 'Ceuta and Melilla': [35.9, -5.3, 'AF'], Chile: [-33.4, -70.6, 'SA'],
  China: [35.0, 105.0, 'AS'], Colombia: [4.6, -74.1, 'SA'], Congo: [-4.3, 15.3, 'AF'],
  'Cook Is': [-21.2, -159.8, 'OC'], Corsica: [42.0, 9.0, 'EU'], 'Costa Rica': [9.9, -84.1, 'NA'],
  Crete: [35.2, 24.9, 'EU'], Croatia: [45.8, 16.0, 'EU'], Cuba: [23.1, -82.4, 'NA'],
  Curacao: [12.2, -69.0, 'SA'], Cyprus: [35.1, 33.4, 'AS'], 'Czech Rep': [50.1, 14.4, 'EU'],
  'DR Congo': [-4.3, 15.3, 'AF'], Denmark: [55.7, 12.6, 'EU'], Dominica: [15.4, -61.4, 'NA'],
  'Dominican Rep': [18.5, -69.9, 'NA'], 'E Malaysia': [3.0, 113.0, 'OC'], Ecuador: [-0.2, -78.5, 'SA'],
  Egypt: [30.0, 31.2, 'AF'], 'El Salvador': [13.7, -89.2, 'NA'], England: [52.5, -1.5, 'EU'],
  'Equatorial Guinea': [3.8, 8.8, 'AF'], Estonia: [59.4, 24.8, 'EU'], Ethiopia: [9.0, 38.7, 'AF'],
  Falklands: [-51.7, -57.9, 'SA'], 'Faroe Is': [62.0, -6.8, 'EU'], Fiji: [-18.1, 178.4, 'OC'],
  Finland: [61.0, 25.0, 'EU'], France: [46.5, 2.5, 'EU'], 'French Guiana': [4.9, -52.3, 'SA'],
  'French Polynesia': [-17.5, -149.6, 'OC'], Gabon: [0.4, 9.4, 'AF'], Gambia: [13.4, -16.6, 'AF'],
  Georgia: [41.7, 44.8, 'AS'], Germany: [51.0, 10.0, 'EU'], Ghana: [5.6, -0.2, 'AF'],
  Gibraltar: [36.1, -5.4, 'EU'], Greece: [38.0, 23.7, 'EU'], Greenland: [64.2, -51.7, 'NA'],
  Grenada: [12.1, -61.7, 'NA'], Guadeloupe: [16.2, -61.5, 'NA'], Guam: [13.5, 144.8, 'OC'],
  Guantanamo: [19.9, -75.2, 'NA'], Guatemala: [14.6, -90.5, 'NA'], Guernsey: [49.5, -2.6, 'EU'],
  Guyana: [6.8, -58.2, 'SA'], Haiti: [18.5, -72.3, 'NA'], Hawaii: [21.3, -157.8, 'OC'],
  Honduras: [14.1, -87.2, 'NA'], 'Hong Kong': [22.3, 114.2, 'AS'], Hungary: [47.5, 19.0, 'EU'],
  Iceland: [64.1, -21.9, 'EU'], India: [21.0, 78.0, 'AS'], Indonesia: [-6.2, 106.8, 'OC'],
  Iran: [35.7, 51.4, 'AS'], Ireland: [53.3, -7.5, 'EU'], 'Isle of Man': [54.2, -4.5, 'EU'],
  Israel: [31.8, 35.0, 'AS'], Italy: [42.5, 12.5, 'EU'], 'Ivory Coast': [5.3, -4.0, 'AF'],
  Jamaica: [18.0, -76.8, 'NA'], Japan: [36.0, 138.0, 'AS'], Jersey: [49.2, -2.1, 'EU'],
  Jordan: [31.9, 35.9, 'AS'], Kaliningrad: [54.7, 20.5, 'EU'], Kazakhstan: [48.0, 68.0, 'AS'],
  Kenya: [-1.3, 36.8, 'AF'], Kiribati: [1.4, 173.0, 'OC'], Kuwait: [29.4, 47.9, 'AS'],
  Kyrgyzstan: [42.9, 74.6, 'AS'], Latvia: [56.9, 24.1, 'EU'], Lebanon: [33.9, 35.5, 'AS'],
  Liberia: [6.3, -10.8, 'AF'], Libya: [32.9, 13.2, 'AF'], Liechtenstein: [47.1, 9.5, 'EU'],
  Lithuania: [54.7, 25.3, 'EU'], Luxembourg: [49.6, 6.1, 'EU'], Macau: [22.2, 113.5, 'AS'],
  Madagascar: [-18.9, 47.5, 'AF'], Madeira: [32.7, -16.9, 'AF'], Malawi: [-13.9, 33.8, 'AF'],
  Malta: [35.9, 14.5, 'EU'], 'Mariana Is': [15.2, 145.7, 'OC'], 'Marshall Is': [7.1, 171.4, 'OC'],
  Martinique: [14.6, -61.0, 'NA'], Mauritania: [18.1, -15.9, 'AF'], Mauritius: [-20.2, 57.5, 'AF'],
  Mexico: [19.4, -99.1, 'NA'], Micronesia: [6.9, 158.2, 'OC'], Moldova: [47.0, 28.8, 'EU'],
  Monaco: [43.7, 7.4, 'EU'], Mongolia: [47.9, 106.9, 'AS'], Montenegro: [42.4, 19.3, 'EU'],
  Montserrat: [16.7, -62.2, 'NA'], Morocco: [33.6, -7.6, 'AF'], Mozambique: [-25.9, 32.6, 'AF'],
  'N Ireland': [54.6, -6.2, 'EU'], 'N Macedonia': [42.0, 21.4, 'EU'], Namibia: [-22.6, 17.1, 'AF'],
  Nepal: [27.7, 85.3, 'AS'], Netherlands: [52.2, 5.3, 'EU'], 'New Caledonia': [-22.3, 166.5, 'OC'],
  'New Zealand': [-41.0, 174.0, 'OC'], Nicaragua: [12.1, -86.3, 'NA'], Nigeria: [9.1, 7.5, 'AF'],
  Norway: [61.0, 9.0, 'EU'], Oman: [23.6, 58.6, 'AS'], Pakistan: [30.0, 70.0, 'AS'],
  Palau: [7.5, 134.6, 'OC'], Panama: [9.0, -79.5, 'NA'], 'Papua New Guinea': [-9.4, 147.2, 'OC'],
  Paraguay: [-25.3, -57.6, 'SA'], Peru: [-12.0, -77.0, 'SA'], Philippines: [14.6, 121.0, 'OC'],
  Poland: [52.0, 19.5, 'EU'], Portugal: [39.5, -8.0, 'EU'], 'Puerto Rico': [18.4, -66.1, 'NA'],
  Qatar: [25.3, 51.5, 'AS'], Reunion: [-21.1, 55.5, 'AF'], Romania: [44.4, 26.1, 'EU'],
  Russia: [55.8, 37.6, 'EU'], Samoa: [-13.8, -171.8, 'OC'], 'San Marino': [43.9, 12.4, 'EU'],
  Sardinia: [40.0, 9.0, 'EU'], 'Saudi Arabia': [24.7, 46.7, 'AS'], Scotland: [56.5, -4.0, 'EU'],
  Senegal: [14.7, -17.4, 'AF'], Serbia: [44.8, 20.5, 'EU'], Seychelles: [-4.6, 55.5, 'AF'],
  'Sierra Leone': [8.5, -13.2, 'AF'], Singapore: [1.3, 103.8, 'AS'], 'Sint Maarten': [18.0, -63.1, 'NA'],
  Slovakia: [48.7, 19.7, 'EU'], Slovenia: [46.1, 14.5, 'EU'], 'Solomon Is': [-9.4, 160.0, 'OC'],
  'South Africa': [-29.0, 25.0, 'AF'], 'South Korea': [37.5, 127.0, 'AS'], Spain: [40.4, -3.7, 'EU'],
  'Sri Lanka': [6.9, 79.9, 'AS'], 'St Helena': [-15.9, -5.7, 'AF'], 'St Kitts': [17.3, -62.7, 'NA'],
  'St Lucia': [14.0, -61.0, 'NA'], 'St Martin': [18.1, -63.1, 'NA'], 'St Vincent': [13.2, -61.2, 'NA'],
  Sudan: [15.6, 32.5, 'AF'], Suriname: [5.8, -55.2, 'SA'], Svalbard: [78.2, 15.6, 'EU'],
  Sweden: [60.0, 15.0, 'EU'], Switzerland: [46.8, 8.2, 'EU'], Taiwan: [25.0, 121.5, 'AS'],
  Tajikistan: [38.6, 68.8, 'AS'], Tanzania: [-6.8, 39.3, 'AF'], Thailand: [13.8, 100.5, 'AS'],
  'Timor Leste': [-8.6, 125.6, 'OC'], Togo: [6.1, 1.2, 'AF'], Tonga: [-21.1, -175.2, 'OC'],
  Trinidad: [10.7, -61.5, 'SA'], Tunisia: [36.8, 10.2, 'AF'], Turkey: [39.9, 32.9, 'EU'],
  Turkmenistan: [37.9, 58.4, 'AS'], 'Turks and Caicos': [21.5, -71.5, 'NA'], Tuvalu: [-8.5, 179.2, 'OC'],
  UAE: [24.5, 54.4, 'AS'], 'US Virgin Is': [18.3, -64.9, 'NA'], USA: [39.0, -98.0, 'NA'],
  Uganda: [0.3, 32.6, 'AF'], Ukraine: [50.5, 30.5, 'EU'], Uruguay: [-34.9, -56.2, 'SA'],
  Uzbekistan: [41.3, 69.3, 'AS'], Vanuatu: [-17.7, 168.3, 'OC'], Venezuela: [10.5, -66.9, 'SA'],
  Vietnam: [21.0, 105.8, 'AS'], 'W Malaysia': [3.1, 101.7, 'AS'], Wales: [52.3, -3.6, 'EU'],
  Zambia: [-15.4, 28.3, 'AF'], Zimbabwe: [-17.8, 31.0, 'AF'],
};

// the big countries are split up by the digit in the call
const USA: Record<string, [number, number]> = {
  '1': [42.5, -71.8], '2': [41.0, -74.5], '3': [40.0, -77.0], '4': [34.0, -83.0], '5': [32.5, -97.0],
  '6': [36.5, -120.0], '7': [43.0, -114.0], '8': [41.0, -83.0], '9': [41.5, -88.5], '0': [41.0, -97.0],
};
const CANADA: Record<string, [number, number]> = {
  '1': [45.5, -63.0], '2': [46.8, -71.2], '3': [44.0, -79.5], '4': [49.9, -97.1], '5': [52.1, -106.7],
  '6': [53.0, -114.0], '7': [49.5, -123.0], '8': [62.5, -114.4], '9': [46.0, -66.0], '0': [48.0, -60.0],
};
const AUSTRALIA: Record<string, [number, number]> = {
  '1': [-35.3, 149.1], '2': [-33.9, 151.2], '3': [-37.8, 145.0], '4': [-27.5, 153.0], '5': [-34.9, 138.6],
  '6': [-31.9, 115.9], '7': [-42.9, 147.3], '8': [-12.5, 130.8], '9': [-29.0, 168.0], '0': [-12.5, 130.8],
};

export type Place = { country: string; lat: number; lon: number; cont: string };

export function placeOf(call: string): Place | null {
  const country = countryOf(call);
  if (!country) return null;
  const p = PLACES[country];
  if (!p) return null;
  let [lat, lon] = p;
  const digit = /[0-9]/.exec(call.split('/')[0].slice(1))?.[0];
  const area = country === 'USA' ? USA : country === 'Canada' ? CANADA : country === 'Australia' ? AUSTRALIA : null;
  if (area && digit && area[digit]) [lat, lon] = area[digit];
  return { country, lat, lon, cont: p[2] };
}

// Maidenhead locator to the middle of the square, DN09 or DN09ax
export function gridToLatLon(grid: string): [number, number] | null {
  const g = grid.trim().toUpperCase();
  if (!/^[A-R]{2}[0-9]{2}([A-X]{2})?$/.test(g)) return null;
  let lon = (g.charCodeAt(0) - 65) * 20 - 180 + Number(g[2]) * 2;
  let lat = (g.charCodeAt(1) - 65) * 10 - 90 + Number(g[3]);
  if (g.length === 6) {
    lon += ((g.charCodeAt(4) - 65) * 5) / 60 + 2.5 / 60;
    lat += ((g.charCodeAt(5) - 65) * 2.5) / 60 + 1.25 / 60;
  } else {
    lon += 1;
    lat += 0.5;
  }
  return [lat, lon];
}

const R_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

// great circle distance in km and beam heading in degrees from a to b
export function path(a: [number, number], b: [number, number]): { km: number; deg: number } {
  const [la1, lo1] = [rad(a[0]), rad(a[1])];
  const [la2, lo2] = [rad(b[0]), rad(b[1])];
  const dLon = lo2 - lo1;
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  const km = 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  const y = Math.sin(dLon) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return { km, deg };
}

// beam heading and distance from home, 62 deg 3400 km
export function beam(call: string, home: [number, number] | null): string {
  if (!home) return '';
  const p = placeOf(call);
  if (!p) return '';
  const { km, deg } = path(home, [p.lat, p.lon]);
  if (km < 150) return 'local';
  const step = km >= 1000 ? 100 : 10;
  return `${Math.round(deg)}\u00b0, ${Math.round(km / step) * step} km`;
}
