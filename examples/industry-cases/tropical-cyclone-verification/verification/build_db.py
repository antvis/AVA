"""Build a standalone read-only analysis database from the distributed CSVs."""
from pathlib import Path
import csv, json, sqlite3
ROOT=Path(__file__).resolve().parents[1]
SCHEMA=json.loads((ROOT/'data/schema.json').read_text())
DB=ROOT/'data/gtcs_october.sqlite'
def read_tables():
    result={}
    for name,meta in SCHEMA.items():
        with (ROOT/'data'/f'{name}.csv').open(encoding='utf-8',newline='') as f:
            reader=csv.DictReader(f)
            assert reader.fieldnames==list(meta['columns']),name
            def cast(k,v):
                if v=='':return None
                return {'INTEGER':int,'REAL':float,'TEXT':str}[meta['columns'][k]](v)
            result[name]=[{k:cast(k,v) for k,v in row.items()} for row in reader]
    return result
def build():
    data=read_tables(); tmp=DB.with_suffix('.tmp.sqlite');tmp.unlink(missing_ok=True)
    con = sqlite3.connect(tmp)
    try:
        for name,meta in SCHEMA.items():
            pk=meta['primary_key'];cols=list(meta['columns'])
            defs=', '.join(f'"{k}" {meta["columns"][k]}'+(' PRIMARY KEY NOT NULL' if k==pk else '') for k in cols)
            con.execute(f'CREATE TABLE "{name}" ({defs})')
            placeholders=','.join('?' for _ in cols)
            con.executemany(f'INSERT INTO "{name}" VALUES ({placeholders})',([r[k] for k in cols] for r in data[name]))
            assert con.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0]==len(data[name])
        assert con.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
        con.commit()
    finally:
        con.close()
    tmp.replace(DB)
    print(f'Built {DB.name}: {len(data)} tables; {sum(map(len,data.values()))} heterogeneous records')
    return data
if __name__=='__main__':build()
