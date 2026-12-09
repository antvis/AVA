import json
import sys
import tempfile
import unittest
from pathlib import Path
from math import ceil

from harbor_terminus.runner.akernel import run_batch
from harbor_terminus.scheduler import RunStatus, Trial, limits, plan_batches, recent_durations


class AKernelQueueTests(unittest.IsolatedAsyncioTestCase):
    def test_limits(self):
        self.assertEqual(limits({}, None, None), (4, 8))
        self.assertEqual(limits({}, 2, 3), (2, 3))
        with self.assertRaises(ValueError):
            limits({}, 4, 3)

    def test_batch_plan_avoids_partial_waves_before_the_last_batch(self):
        for count, concurrency, capacity in [(4, 2, 3), (6, 2, 3), (22, 4, 8), (9, 4, 5), (3, 4, 8)]:
            trials = [Trial(i, "dataset", Path(str(i)), "variant", (), Path()) for i in range(count)]
            batches = list(plan_batches(trials, concurrency, capacity, {}))
            self.assertTrue(all(len(batch) <= capacity for batch in batches))
            self.assertEqual(sum(ceil(len(batch) / concurrency) for batch in batches), ceil(count / concurrency))
            self.assertEqual([trial for batch in batches for trial in batch], trials)

    def test_history_groups_similarly_sized_trials_when_complete(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            done = root / "run-1"
            done.mkdir()
            values = [5, 40, 7, 43]
            trials = [Trial(i, "dataset", Path(str(i)), "variant", (), root) for i in range(4)]
            (done / "report.json").write_text(json.dumps({"results": [
                {"backend": "akernel", "agent_model": "flash", "status": "executed", "variant": t.variant,
                 "dataset": t.dataset, "task": t.task.name, "remote": {"duration_sec": seconds}}
                for t, seconds in zip(trials, values)
            ]}))
            self.assertEqual(recent_durations(root, "other"), {})
            history = recent_durations(root, "flash")
            self.assertEqual(list(plan_batches(trials, 2, 3, history)), [(trials[3], trials[1]), (trials[2], trials[0])])
            del history[trials[0].label]
            self.assertEqual(list(plan_batches(trials, 2, 3, history)), [tuple(trials[:2]), tuple(trials[2:])])

    async def test_failed_job_preserves_downloaded_trials(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "case"
            (source / "environment").mkdir(parents=True)
            (source / "environment/Dockerfile").write_text("FROM scratch\n")
            (source / "task.toml").write_text('[task]\nname = "tests/case"\n')
            (source / "instruction.md").write_text("Create a report.\n")
            (source / "judge-input.toml").write_text('reference = "private"\n')
            trials = [Trial(i, "dataset", source, f"v{i}", (), root / f"trial-{i}") for i in (1, 2)]
            status = RunStatus(root / "status.json", "akernel", trials, concurrency=2, capacity=2)
            cli = root / "ant-harbor-test"
            cli.write_text(f"#!{sys.executable}\n" + '''
import json
import sys
from pathlib import Path
from math import ceil

job = json.loads(Path(sys.argv[3]).read_text())
assert job["n_concurrent_trials"] == 2
keys = sorted(Path(job["tasks"]["path"]).iterdir())
assert len(keys) == 2 and not any((task / "judge-input.toml").exists() for task in keys)
output = Path(job["output_dir"])
output.mkdir()
(output / "config.json").write_text('{"jobId":"job-1"}')
print("🔗 Job 详情：https://example.test/job-1", flush=True)
markers = []
for index, task in enumerate(keys, 1):
    print(f"已提交 trial：task={task.name} agent=terminus-2#0 attempt=0 trial id={index}（排队中）", flush=True)
    print(f"trial id={index} 开始运行：task={task.name} agent=terminus-2#0", flush=True)
    path = output / task.name
    (path / "artifacts").mkdir(parents=True)
    markers.append({"task": task.name, "trial_id": index, "status": "COMPLETED" if index == 1 else "FAILED", "downloaded": index == 1})
    (path / "ant-harbor-meta.json").write_text(json.dumps(markers[-1]))
    if index == 1:
        (path / "result.json").write_text('{"exception_info":null,"started_at":"2026-12-09T11:00:00Z","finished_at":"2026-12-09T11:00:02.500Z"}')
        (path / "artifacts/report.html").write_text("<html>completed</html>")
        print(f"结果已下载到 {path}（trial id=1）", flush=True)
(output / "ant-harbor-meta.json").write_text(json.dumps({"job_id":"job-1","job_status":"FAILED","trials":markers}))
raise SystemExit(1)
''')
            cli.chmod(0o700)
            config = {
                "cli": str(cli), "agent": "terminus-2", "api_key_env": "TEST_KEY",
                "max_turns": 10, "poll_interval": 3, "heartbeat_interval": 5,
            }
            results = await run_batch(tuple(trials), 1, root, config, "model", "https://example.test/v1", status)
            self.assertEqual(results[1].report, "<html>completed</html>")
            self.assertTrue(results[1].remote["downloaded"])
            self.assertEqual(results[1].remote["duration_sec"], 2.5)
            self.assertEqual(results[2].remote["status"], "FAILED")
            self.assertIn("downloaded=False", results[2].error)
            snapshot = json.loads(status.path.read_text())
            self.assertEqual(snapshot["jobs"][0]["job_id"], "job-1")
            self.assertEqual(snapshot["jobs"][0]["status"], "FAILED")
            self.assertEqual([t["remote"]["trial_id"] for t in snapshot["trials"]], [1, 2])
