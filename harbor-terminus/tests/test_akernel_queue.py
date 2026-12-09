import json
import sys
import tempfile
import unittest
from pathlib import Path

from harbor_terminus.runner.akernel import run_batch
from harbor_terminus.scheduler import RunStatus, Trial, limits


class AKernelQueueTests(unittest.IsolatedAsyncioTestCase):
    def test_limits(self):
        self.assertEqual(limits({}, None, None), (4, 8))
        self.assertEqual(limits({}, 2, 3), (2, 3))
        with self.assertRaises(ValueError):
            limits({}, 4, 3)

    async def test_failed_job_preserves_downloaded_trials(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "case"
            (source / "environment").mkdir(parents=True)
            (source / "environment/Dockerfile").write_text("FROM scratch\n")
            (source / "task.toml").write_text('[task]\nname = "tests/case"\n')
            (source / "instruction.md").write_text("Create a report.\n")
            (source / "judge-input.toml").write_text('reference = "private"\n')
            condition = root / "condition.md"
            condition.write_text("Use the experiment CLI.\n")
            trials = [
                Trial(1, "dataset", source, "baseline", (), root / "trial-1"),
                Trial(2, "dataset", source, "with-cli", (), root / "trial-2", condition),
            ]
            status = RunStatus(root / "status.json", "akernel", trials, concurrency=2, capacity=2)
            cli = root / "ant-harbor-test"
            cli.write_text(f"#!{sys.executable}\n" + '''
import json
import sys
from pathlib import Path

job = json.loads(Path(sys.argv[3]).read_text())
assert job["n_concurrent_trials"] == 2
keys = sorted(Path(job["tasks"]["path"]).iterdir())
assert len(keys) == 2 and not any((task / "judge-input.toml").exists() for task in keys)
assert (keys[0] / "instruction.md").read_text().strip() == "Create a report."
assert (keys[1] / "instruction.md").read_text().splitlines()[-1] == "Use the experiment CLI."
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
        (path / "result.json").write_text('{"exception_info":null}')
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
            self.assertEqual(results[2].remote["status"], "FAILED")
            self.assertIn("downloaded=False", results[2].error)
            snapshot = json.loads(status.path.read_text())
            self.assertEqual(snapshot["jobs"][0]["job_id"], "job-1")
            self.assertEqual(snapshot["jobs"][0]["status"], "FAILED")
            self.assertEqual([t["remote"]["trial_id"] for t in snapshot["trials"]], [1, 2])
