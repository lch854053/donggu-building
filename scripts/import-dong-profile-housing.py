"""Import the Donggu rows of the KOSIS DT_1JU1501 bulk CSV (읍면동 release)."""

import csv
from decimal import Decimal
import json
from pathlib import Path
import sys


def count(row, key):
    number = Decimal(row[key])
    if number < 0 or number != int(number):
        raise ValueError(f"Invalid count: {key}")
    return int(number)


def housing(row):
    total = count(row, "주택_계")
    collective = total - count(row, "단독주택_계") - count(row, "비주거용 건물 내 주택")
    groups = [row[key] for key in ("아파트", "연립주택", "다세대주택")]
    published = sum(count({"group": value}, "group") for value in groups if value != "X")
    # The combined group is exhaustive; never treat a suppressed cell as zero
    # or attempt to publish the value of an individual suppressed category.
    if not 0 <= published <= collective or ("X" not in groups and published != collective):
        raise ValueError(f"Housing categories do not reconcile: {row}")
    return {"total": total, "collective": collective}


def main():
    root = Path(__file__).resolve().parents[1]
    names = set(json.loads((root / "haengjeong.json").read_text(encoding="utf-8"))["hdong2bjd"])
    source = Path(sys.argv[1])
    try:
        lines = source.read_text(encoding="utf-8-sig").splitlines()
    except UnicodeDecodeError:
        lines = source.read_text(encoding="cp949").splitlines()
    header = next(i for i, line in enumerate(lines) if "C행정구역별(읍면동)" in line)
    rows, district, years = {}, None, set()
    for row in csv.DictReader(lines[header:]):
        code = row["C행정구역별(읍면동)"].lstrip("'").strip()
        if code == "24010":
            if district is not None:
                raise ValueError("Expected one census year")
            district = housing(row)
        elif code.startswith("24010") and len(code) == 8:
            name = row["행정구역별(읍면동)"].strip()
            if name in rows:
                raise ValueError(f"Duplicate district: {name}")
            rows[name] = housing(row)
        else:
            continue
        years.add(int(row["시점"]))
    if len(years) != 1 or set(rows) != names or any(not row["total"] for row in rows.values()) or district != {
        key: sum(row[key] for row in rows.values()) for key in ("total", "collective")
    }:
        raise ValueError("Census and district totals do not reconcile")
    output = {"version": 1, "year": years.pop(), "tableId": "DT_1JU1501", "rows": rows}
    (root / "data/dong-profile-housing.json").write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
