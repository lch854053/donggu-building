import {mapHouseholds, vacancyGrade} from './map-theme-data.js';

// Local metric approximation for Dong-gu; grid origin and area are independent of zoom and filters.
const X0 = 126.9, Y0 = 35.1, MX = 91000, MY = 111000;
export const gridSize = 250;
export const heatRadius = 250;
export const gridBands = [[2,'1~2개소','#f5ca82'], [5,'3~5개소','#e8924b'], [10,'6~10개소','#c75430'], [Infinity,'11개소 이상','#8e2330']];
export const heatColors = ['#a6e4db','#47bba9','#16897c','#155a69','#162d4d'];
const heatMax = 1800;
const isPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const metric = ([x,y]) => [(x-X0)*MX,(y-Y0)*MY];
const geo = (x,y) => [Y0+y/MY,X0+x/MX]; // Leaflet [lat, lng]

export function vacancyGrid(rows) {
  const cells = new Map();
  for (const {point, grade} of rows) {
    if (!isPoint(point) || !vacancyGrade(grade)) continue;
    const [x,y] = metric(point).map(m => Math.floor(m/gridSize)*gridSize);
    const key = `${x}:${y}`;
    if (!cells.has(key)) cells.set(key, {bounds:[geo(x,y),geo(x+gridSize,y+gridSize)], count:0, lon:0, lat:0});
    const cell = cells.get(key);
    cell.lon += point[0]; cell.lat += point[1]; cell.count++;
  }
  return [...cells.values()].map(({bounds,count,lon,lat}) => ({bounds,count,centroid:[lat/count,lon/count]}));
}

// Each confirmed household contributes to a compact kernel around its complex's reference point.
// A constant metric radius and color scale make the same intensity comparable across map views.
export function householdHeat(rows) {
  const points = [];
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const {point, hhld} of rows) {
    const weight = mapHouseholds(hhld);
    if (!weight || !isPoint(point)) continue;
    const [x,y] = metric(point);
    points.push({x,y,weight});
    left = Math.min(left,x-heatRadius); right = Math.max(right,x+heatRadius);
    bottom = Math.min(bottom,y-heatRadius); top = Math.max(top,y+heatRadius);
  }
  if (!points.length) return null;
  const step = Math.max(20,(right-left)/600,(top-bottom)/600);
  const width = Math.ceil((right-left)/step), height = Math.ceil((top-bottom)/step);
  const values = new Float32Array(width*height);
  for (const {x,y,weight} of points) {
    const cx = (x-left)/step - .5, cy = (top-y)/step - .5, radius = heatRadius/step;
    for (let row = Math.max(0,Math.ceil(cy-radius)); row <= Math.min(height-1,Math.floor(cy+radius)); row++) {
      for (let col = Math.max(0,Math.ceil(cx-radius)); col <= Math.min(width-1,Math.floor(cx+radius)); col++) {
        const k = 1 - ((row-cy)**2+(col-cx)**2)/radius**2;
        if (k > 0) values[row*width+col] += weight*k*k;
      }
    }
  }
  return {width,height,values,bounds:[geo(left,top-height*step),geo(left+width*step,top)]};
}

const rgb = heatColors.map(color => [1,3,5].map(i => parseInt(color.slice(i,i+2),16)));
const heatRamp = Array.from({length:256}, (_, i) => {
  const t = i/255, index = t*(rgb.length-1), a = Math.floor(index), f = index-a;
  return [...rgb[a].map((v,j) => Math.round(v+(rgb[Math.min(a+1,rgb.length-1)][j]-v)*f)), Math.round(210*Math.min(1,t*2.9))];
});

export function colorHouseholdHeat(values, rgba) {
  for (let i = 0; i < values.length; i++) {
    const intensity = Math.sqrt(Math.min(1,values[i]/heatMax));
    rgba.set(heatRamp[Math.round(intensity*255)],i*4);
  }
}
