"""Independent reference calculations using Python, then replay the same queries with SQLite.
This is not an AVA execution. See run-ava.mjs for the separate AVA gate.
"""
from collections import Counter, defaultdict
from pathlib import Path
import argparse, csv, json, math, sqlite3
from build_db import read_tables, build, DB, ROOT
CUTOFF='2026-10-31T14:05:02Z';EPS=1e-6

def independently_compute(t):
    f=t['forecasts'];v=t['verifications'];s={r['source_id'] for r in t['sources']};h={r['source_id'] for r in t['historical_sources']};c=t['corrections']
    assert not s&h
    fi={r['forecast_id'] for r in f};vi={r['forecast_id'] for r in v};due={r['forecast_id'] for r in f if r['valid_utc']<=CUTOFF}
    assert fi>=vi and due==vi and len(fi)==len(f) and len(vi)==len(v)
    raw={r['forecast_id']:r['verification_status_raw'] for r in v};effective=raw.copy();events=defaultdict(list)
    for e in sorted(c,key=lambda r:r['event_order']):
        assert raw[e['forecast_id']]==e['original_status'];events[e['forecast_id']].append(e);effective[e['forecast_id']]=e['effective_status']
    a=Counter(raw.values());b=Counter(effective.values())
    coverage=dict(forecasts=len(f),due_by_time=len(due),not_yet_due=len(f)-len(due),registered_verifications=len(v),raw_verified=a['VERIFIED'],raw_partial=a['PARTIAL_VERIFIED'],raw_not_verified=a['NOT_VERIFIED'],effective_verified=b['VERIFIED'],effective_partial=b['PARTIAL_VERIFIED'],effective_not_verified=b['NOT_VERIFIED'])
    def source_counts(kind,ids):
        return dict(reference_kind=kind,nonnull_references=len(ids),frozen_match=sum(k in s for k in ids),historical_match=sum(k not in s and k in h for k in ids),unresolved=sum(k not in s and k not in h for k in ids),missing_frozen_ids=len({k for k in ids if k not in s}))
    source=[source_counts('analysis_source',[r['analysis_source_id'] for r in v if r['analysis_source_id'] is not None]),source_counts('forecast_source',[r['source_id'] for r in f])]
    def pairs(column):return [(r['requested_window_hours'],r[column]) for r in f if r['requested_window_hours'] is not None and r[column] is not None]
    rp=pairs('recorded_actual_lead_hours');ep=pairs('computed_elapsed_hours')
    timing=dict(forecasts=len(f),unknown_issued_time=sum(r['issued_utc'] is None for r in f),comparable_recorded_windows=len(rp),unequal_recorded_windows=sum(abs(x-y)>EPS for x,y in rp),comparable_elapsed_windows=len(ep),unequal_elapsed_windows=sum(abs(x-y)>EPS for x,y in ep),october_forecasts_valid_after_cutoff=sum(r['valid_utc']>CUTOFF for r in f))
    by_v={r['forecast_id']:r for r in v}
    replay=[dict(forecast_id=k,raw_status=raw[k],effective_status=effective[k],correction_events=len(events[k]),last_event_order=events[k][-1]['event_order'],position_error_km=by_v[k]['position_error_km']) for k in sorted(events)]
    groups=defaultdict(list)
    for r in v:groups[r['analysis_layer']].append(r)
    def computable(r):return r['position_error_km'] is not None and r['analysis_valid_utc'] is not None and r['analysis_valid_utc']==r['forecast_valid_utc'] and all(r[x] is not None for x in ('forecast_lat','forecast_lon','analysis_lat','analysis_lon'))
    evidence=[dict(analysis_layer=k,registered_rows=len(rows),numeric_position_errors=sum(r['position_error_km'] is not None for r in rows),independently_recomputable_rows=sum(computable(r) for r in rows)) for k,rows in sorted(groups.items())]
    daily_cols=['logical_date','forecast_objects','due_by_time','verification_rows_as_archived','effective_verified','effective_partial','effective_not_verified','effective_not_yet_due']
    daily=[{k:r[k] for k in daily_cols} for r in sorted(t['snapshot_daily'],key=lambda r:r['logical_date'])]
    recovery=[dict(source_id=r['source_id'],record_snapshot=r['record_snapshot'],archived_occurrences=r['archived_occurrences'],distinct_record_versions=r['distinct_record_versions'],forecast_references=sum(x['source_id']==r['source_id'] for x in f)) for r in sorted(t['historical_sources'],key=lambda r:r['source_id'])]
    # Independently compute great-circle distance from archived same-valid-time coordinate pairs.
    distances=[]
    for r in v:
        if not computable(r):continue
        a,b,c1,d=map(math.radians,(r['forecast_lat'],r['forecast_lon'],r['analysis_lat'],r['analysis_lon']))
        z=math.sin((c1-a)/2)**2+math.cos(a)*math.cos(c1)*math.sin((d-b)/2)**2
        km=6371.0088*2*math.asin(min(1,math.sqrt(max(0,z))))
        residual=abs(km-r['position_error_km'])
        distances.append(dict(forecast_id=r['forecast_id'],recorded_km=r['position_error_km'],recomputed_km=km,absolute_residual_km=residual,within_0_05_km=residual<=0.050000001))
    assert len(distances)==98 and all(r['within_0_05_km'] for r in distances)
    result={'01-verification-coverage':[coverage],'02-source-integrity':source,'03-temporal-semantics':[timing],'04-correction-replay':replay,'05-position-evidence':evidence,'06-daily-coverage':daily,'07-source-recovery-detail':recovery}
    return result,distances

def compare(actual,expected,tag):
    assert len(actual)==len(expected),(tag,'row count',len(actual),len(expected))
    for i,(x,y) in enumerate(zip(actual,expected)):
        assert set(x)==set(y),(tag,i,'columns',list(x),list(y))
        for k,val in y.items():
            got=x[k]
            if isinstance(val,(int,float)) and type(val)!=bool:
                assert type(got) in (int,float) and abs(got-val)<=EPS,(tag,i,k,got,val)
            else:assert got==val,(tag,i,k,got,val)

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--write-reference',action='store_true',help='explicitly regenerate reference outputs; do not use to hide regressions');args=parser.parse_args()
    t=build();expected,distances=independently_compute(t)
    ref=ROOT/'reference-results'/'expected-results.json';result_path=ROOT/'reference-results'/'position-error-recheck.csv'
    if args.write_reference:
        ref.write_text(json.dumps(expected,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
        with result_path.open('w',encoding='utf-8',newline='') as out:
            w=csv.DictWriter(out,fieldnames=list(distances[0]),lineterminator='\n');w.writeheader();w.writerows(distances)
    else:
        stored=json.loads(ref.read_text());assert set(stored)==set(expected)
        for k,v in expected.items():compare(v,stored[k],'Python reference '+k)
        with result_path.open(encoding='utf-8',newline='') as file:stored_dist=list(csv.DictReader(file))
        assert len(stored_dist)==len(distances)
        for old,new in zip(stored_dist,distances):
            assert old['forecast_id']==new['forecast_id'] and old['within_0_05_km']=='True'
            for k in ('recorded_km','recomputed_km','absolute_residual_km'):assert abs(float(old[k])-new[k])<=EPS
    receipt={'python_reference':'PASS','sqlite_queries':{},'distance_recheck':{'rows':len(distances),'tolerance_km':0.05,'max_absolute_residual_km':max(r['absolute_residual_km'] for r in distances),'status':'PASS'},'ava_execution':'NOT_EXECUTED'}
    with sqlite3.connect(f'file:{DB.as_posix()}?mode=ro',uri=True) as con:
        con.row_factory=sqlite3.Row
        for q in sorted((ROOT/'queries').glob('*.sql')):
            rows=[dict(x) for x in con.execute(q.read_text())];compare(rows,expected[q.stem],q.stem);receipt['sqlite_queries'][q.stem]={'status':'PASS','rows':len(rows)}
    print(json.dumps(receipt,indent=2));return receipt
if __name__=='__main__':main()
