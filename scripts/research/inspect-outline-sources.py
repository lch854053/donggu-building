"""Offline source audit. Output is research-only; never rewrites deployed data."""
import argparse
import csv
import json
import struct
from collections import Counter, defaultdict
from pathlib import Path
from time import monotonic


def dbf(path):
    with path.open('rb') as stream:
        header = stream.read(32)
        count, start, size = struct.unpack_from('<IHH', header, 4)
        fields, pos = [], 1
        for _ in range((start - 33) // 32):
            descriptor = stream.read(32)
            name = descriptor[:11].split(b'\0')[0].decode('ascii')
            width = descriptor[16]
            fields.append((name, pos, pos + width))
            pos += width
        stream.seek(start)
        for _ in range(count):
            raw = stream.read(size)
            if len(raw) != size:
                raise ValueError(f'Truncated DBF: {path.name}')
            if raw[:1] != b'*':
                yield {k: raw[a:b].decode('cp949', errors='replace').strip(' \0') for k, a, b in fields}


def pnu(v):
    return '12210' + v[5:] if len(v) == 19 and v[:5] == '29110' else v


def profile(values):
    counts = Counter(v for v in values if v)
    return dict(present=sum(counts.values()), distinct=len(counts), repeatedValues=sum(n > 1 for n in counts.values()),
                lengths=dict(Counter(map(len, counts))), leadingZero=sum(v.startswith('0') for v in counts),
                separated=sum('-' in v for v in counts), regionPrefix=sum(v.startswith(('29110', '12210')) for v in counts))


def number(value, integral=False):
    try:
        n = float(value)
        return (int(n) if integral else n) if 0 < n < float('inf') and (not integral or n.is_integer()) else None
    except (TypeError, ValueError):
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('master', 'd199', 'd197', 'out'):
        parser.add_argument('--'+name, required=True, type=Path)
    parser.add_argument('--d010', type=Path, action='append', default=[])
    args = parser.parse_args()
    started = monotonic()
    root = Path(__file__).resolve().parents[2] / 'data/figure-ground'
    manifest = json.loads((root / 'manifest.json').read_text())
    buildings = {str(f['id']):f['properties'] for cell in manifest['cells']
                 for f in json.loads((root / cell['file']).read_text())['features']}
    master = list(dbf(args.master))
    def read_csv(path):
        with path.open(encoding='cp949', newline='') as stream:
            return list(csv.DictReader(stream))
    d199, d197 = map(read_csv, (args.d199, args.d197))
    labels = defaultdict(set)
    for r in d199 + d197:
        if r['건축물구조코드'] and r['건축물구조명']:
            labels[r['건축물구조코드'].zfill(2)].add(r['건축물구조명'].strip())
    sources = [('master', args.master, master, 'UFID', 'PNU', ['UFID','PNU','BLDRGST_PK','BD_MGT_SN','GEOIDN','BLDG_PNU']),
               ('d199', args.d199, d199, 'GIS건물통합식별번호', '고유번호', ['GIS건물통합식별번호','고유번호','건물식별번호']),
               ('d197', args.d197, d197, 'GIS건물통합식별번호', '고유번호', ['GIS건물통합식별번호','고유번호','건물식별번호'])]
    evidence, edges, report = defaultdict(lambda: defaultdict(list)), [], {}
    master_keys = {}
    for source, path, rows, key, parcel, identifiers in sources:
        counts = Counter(r[key] for r in rows)
        matching = [r for r in rows if counts[r[key]] == 1 and r[key] in buildings and pnu(r[parcel]) == pnu(buildings[r[key]].get('pnu', ''))]
        report[source] = dict(file=path.name, rows=len(rows), fields=list(rows[0]), matching=len(matching),
                              identifiers={k:profile(r[k] for r in rows) for k in identifiers})
        for r in matching:
            uid = r[key]
            if source == 'master':
                codes = labels[r['STRCT_CD'].zfill(2)]
                raw = dict(floors=r['GRND_FLR'], basement=r['UGRND_FLR'], archArea=r['ARCHAREA'], totalArea=r['TOTALAREA'],
                           name=r['BLD_NM'], dong=r['DONG_NM'], year=r['USEAPR_DAY'][:4], structure=next(iter(codes)) if len(codes)==1 else '', purposeCode=r['USABILITY'])
                master_keys[uid] = r['BLDRGST_PK']
            else:
                raw = dict(floors=r['지상층수'], basement=r['지하층수'], archArea=r.get('건물건축면적'), totalArea=r['건물연면적'],
                           name=r['건물명'], dong=r['건물동명'], year=r['사용승인일자'][:4], structure=r['건축물구조명'], purposeCode=r['주요용도코드'])
            for field, value in raw.items():
                if field in ('year','floors','basement','archArea','totalArea'):
                    value = number(value, field in ('year','floors','basement'))
                if field == 'year' and value is not None and not 1800 <= value <= 2026:
                    continue
                if value:
                    evidence[uid][field].append(dict(value=value, source=source, version=path.name))
            for field in identifiers:
                if field not in (key, parcel) and r[field]:
                    edges.append(dict(footprintId=uid, pnu=pnu(r[parcel]), fromField=key, toField=field, value=r[field],
                                      source=source, version=path.name, method='same-record/exact-id-and-pnu', state='source-evidence-only'))
    for path in args.d010:
        selected, fields, total = [], [], 0
        for r in dbf(path):
            total += 1
            fields = fields or list(r)
            if r['A1'] in buildings:
                selected.append(r)
        same = [r for r in selected if pnu(r['A2']) == pnu(buildings[r['A1']].get('pnu',''))]
        report[path.name] = dict(rows=total, fields=fields, matchingId=len(selected), matchingIdPnu=len(same),
                                 a19EqualsNonemptyMaster=sum(bool(r['A19']) and r['A19'] == master_keys.get(r['A1']) for r in same),
                                 identifiers={k:profile(r[k] for r in same) for k in ('A0','A1','A2','A19')})
    enriched = {}
    conflicts = Counter()
    for uid, fields in evidence.items():
        for k, values in fields.items():
            unique = {v['value'] for v in values}
            if len(unique) != 1 or (buildings[uid].get(k) and buildings[uid][k] not in unique):
                conflicts[k] += 1
            elif not buildings[uid].get(k):
                enriched.setdefault(uid, {})[k] = dict(value=values[0]['value'], sources=values)
    sizes = Counter((e['toField'],e['value']) for e in edges)
    for e in edges:
        e['targetOccurrences'] = sizes[(e['toField'],e['value'])]
    coverage = {k: [sum(bool(r.get(k)) for r in buildings.values()),
                    sum(bool(r.get(k) or enriched.get(uid, {}).get(k)) for uid,r in buildings.items())]
                for k in ('year','purposeCode','structure','floors','basement','archArea','totalArea','name','dong')}
    args.out.mkdir(parents=True, exist_ok=True)
    summary = dict(footprintVersion=manifest['generatedAt'], footprints=len(buildings), sources=report,
                   conflicts=dict(conflicts), coverage=coverage, edges=len(edges), seconds=round(monotonic()-started, 2))
    for name, data in [('source-report', summary), ('attribute-candidates', enriched), ('identifier-edges', edges)]:
        (args.out / f'{name}.json').write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
    print(json.dumps({k:v for k,v in summary.items() if k != 'sources'}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
