export function polygonIndex(data, version) {
  const road = new Map(), parcel = new Map();
  const add = (map,key,shape) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(shape);
  };
  if (data?.version === version) for (const shape of data.shapes || []) {
    add(road,shape.key,shape);
    add(parcel,shape.pnu,shape);
  }
  return { road, parcel };
}

export function displayPolygons(index, rows) {
  const groups = new Map();
  for (const row of rows) {
    const {roadKey,pnu,precision} = row.feature.properties;
    const byRoad = precision === '도로명주소 대표점';
    const candidates = byRoad ? index.road.get(roadKey) : index.parcel.get(pnu);
    for (const shape of candidates || []) {
      if (!groups.has(shape)) groups.set(shape,{geometry:shape.geometry,rows:[],parcel:!byRoad});
      const group = groups.get(shape);
      group.parcel ||= !byRoad;
      group.rows.push(row);
    }
  }
  return [...groups.values()];
}
