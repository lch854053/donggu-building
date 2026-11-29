let request;

export function loadVacantList() {
  request ||= fetch('/vacantlist_donggu.json').then(response => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }).then(rows => {
    if (!Array.isArray(rows)) throw new Error('빈집 목록 형식 오류');
    return rows;
  }).catch(error => {
    request = null;
    throw error;
  });
  return request;
}

export function vacantSnapshot(rows) {
  return {count: rows.length, dates: [...new Set(rows.map(row => row.baseDate).filter(Boolean))].sort()};
}
