// Named legal neighborhood and an exact parcel only. Keep mountain lots distinct.
export function permitMapParcel(address) {
  const m = String(address ?? '').trim().match(/(?:^|\s)동구\s+([가-힣0-9]+(?:동|가))\s+(산\s*)?(\d{1,4})(?:-(\d{1,4}))?(?:\s*번지)?$/);
  return m && Number(m[3]) > 0 ? `${m[1]} ${m[2] ? '산' : ''}${Number(m[3])}${Number(m[4]) ? `-${Number(m[4])}` : ''}` : null;
}

export function permitMapGroups(rows, points, stages, selected = '', keepRows = false) {
  const labels = new Set(stages.map(([label]) => label));
  const parcels = new Map();
  let plotted = 0, total = 0;
  for (const row of rows) {
    if (!labels.has(row.stage) || (selected && row.stage !== selected)) continue;
    total++;
    const key = permitMapParcel(row.address);
    if (!key) continue;
    const point = (Object.hasOwn(points, key) && points[key]) || (row.dongMatch === 'cadastre-boundary' && row.dongPoint);
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) continue;
    if (!parcels.has(key)) parcels.set(key, { key, point, count: 0, stages: new Map(), ...(keepRows && { rows: [] }) });
    const parcel = parcels.get(key);
    parcel.count++;
    parcel.stages.set(row.stage, (parcel.stages.get(row.stage) || 0) + 1);
    if (keepRows) parcel.rows.push(row);
    plotted++;
  }
  return { parcels: [...parcels.values()], plotted, total };
}
