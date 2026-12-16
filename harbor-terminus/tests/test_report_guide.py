import json
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path
from unittest.mock import AsyncMock, patch

from harbor.models.task.task import Task

from harbor_terminus.runner import run
from harbor_terminus.runner.akernel import prepare_task, run_batch
from harbor_terminus.runner.report_guide import report_guides, verify_report_guides
from harbor_terminus.scheduler import RunStatus, Trial


class ReportGuideTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.case = self.root / "case"
        (self.case / "environment").mkdir(parents=True)
        (self.case / "environment/Dockerfile").write_text("FROM scratch\n")
        (self.case / "task.toml").write_text('[task]\nname = "tests/case"\n')
        (self.case / "instruction.md").write_text("请生成报告。\n")
        self.skill = self.root / "ava"
        (self.skill / "references").mkdir(parents=True)
        (self.skill / "SKILL.md").write_text("---\nname: ava\ndescription: demo\n---\n正文\n")
        self.guide = self.skill / "references/reports.md"
        self.content = "# 数据报告\n\n[核验](validation.md)\n" + "示例\n" * 3000 + "文末要求\n"
        self.guide.write_text(self.content)
        self.refs = self.guide.parent
        (self.refs / "playbooks").mkdir()
        for path in ("analysis.md", "validation.md", "playbooks/discovery.md", "playbooks/trend.md"):
            (self.refs / path).write_text(f"# {path}\n\n独立的正文 {path}\n")

    async def local_prompt(self, skills):
        # Stop at the Harbor boundary and assemble the actual Task without Docker.
        class StopBeforeLaunch(Exception):
            pass

        with patch("harbor.trial.trial.Trial.create", side_effect=StopBeforeLaunch) as create:
            with self.assertRaises(StopBeforeLaunch):
                await run(self.case, self.root, {
                    "agent": "terminus-2", "api_key_env": "TEST_KEY",
                }, "model", "https://example.test/v1", skills)
        config = create.call_args.args[0]
        self.assertEqual(config.agent.kwargs, {"record_terminal_session": False})
        return Task(
            config.task.path, disable_verification=True,
            extra_instruction_paths=config.extra_instruction_paths,
            extra_instructions=config.extra_instructions,
        ).instruction

    def remote_prompt(self, skills):
        target = self.root / "remote"
        prepare_task(self.case, target, tuple(skills))
        return Task(target, disable_verification=True).instruction

    async def test_complete_guide_present_before_first_turn(self):
        snapshot = self.skill.rename(self.root / "snapshot")
        for prompt in (await self.local_prompt([snapshot]), self.remote_prompt([snapshot])):
            self.assertTrue(prompt.startswith("请生成报告。"))
            self.assertEqual(prompt.count(self.content), 1)
            self.assertLess(prompt.index("正文"), prompt.index(self.content))
            self.assertIn("snapshot/references/reports.md", prompt)
            self.assertIn(sha256(self.content.encode()).hexdigest(), prompt)
            for path in snapshot.glob("references/**/*.md"):
                self.assertEqual(prompt.count(path.read_text()), 1)
        self.assertEqual((self.case / "instruction.md").read_text(), "请生成报告。\n")

    def test_playbook_catalog_tracks_additions_and_missing_targets(self):
        target = self.refs / "playbooks/new.md"
        target.write_text("新策略正文")
        self.assertIn("ava/references/playbooks/new.md", [g.path for g in report_guides([self.skill])])
        target.write_text("   ")
        with self.assertRaisesRegex(ValueError, "Empty.*new.md"):
            report_guides([self.skill])
        target.unlink()
        entry = self.skill / "SKILL.md"
        entry.write_text(entry.read_text() + "[新策略](references/playbooks/new.md#用法)")
        with self.assertRaisesRegex(ValueError, "Missing.*new.md"):
            report_guides([self.skill])

    def test_missing_catalog_or_external_target_fails(self):
        for path in (self.refs / "playbooks").iterdir():
            path.unlink()
        with self.assertRaisesRegex(ValueError, "Missing.*playbooks"):
            report_guides([self.skill])
        (self.refs / "playbooks/outside.md").symlink_to(self.case / "instruction.md")
        with self.assertRaisesRegex(ValueError, "Missing.*outside.md"):
            report_guides([self.skill])

    async def test_missing_guide_stops_before_launch(self):
        self.guide.unlink()
        with self.assertRaisesRegex(ValueError, "Missing.*reports.md"):
            await self.local_prompt([self.skill])
        with self.assertRaisesRegex(ValueError, "Missing.*reports.md"):
            self.remote_prompt([self.skill])

    async def test_empty_guide_stops_before_launch(self):
        self.guide.write_text("\n   \n")
        with self.assertRaisesRegex(ValueError, "Empty.*reports.md"):
            await self.local_prompt([self.skill])
        with self.assertRaisesRegex(ValueError, "Empty.*reports.md"):
            self.remote_prompt([self.skill])

    async def test_other_skills_and_baseline_do_not_inject_guide(self):
        other = self.root / "other"
        other.mkdir()
        (other / "SKILL.md").write_text("另一份技能\n")
        for prompt in (await self.local_prompt([other]), self.remote_prompt([other])):
            self.assertIn("另一份技能", prompt)
            self.assertNotIn("reports.md", prompt)
        self.assertEqual((await self.local_prompt([])).strip(), "请生成报告。")

    def write_trajectory(self, directory, message, later=None):
        steps = [
            {"source": "system", "message": "system"},
            {"source": "user", "message": message},
            {"source": "agent", "message": "sensitive command"},
        ]
        if later:
            steps.append({"source": "user", "message": later})
        (directory / "agent").mkdir(exist_ok=True)
        (directory / "agent/trajectory.json").write_text(json.dumps({"steps": steps}))

    def test_only_complete_initial_user_message_with_matching_digest_counts(self):
        guides = report_guides([self.skill])
        prompt = self.remote_prompt([self.skill])
        digest = guides[0].digest
        receipt = self.root / "report-guide.json"
        self.guide.write_text("运行中修改的文档")
        self.write_trajectory(self.root, prompt)
        verify_report_guides(self.root, guides)
        self.assertEqual(json.loads(receipt.read_text()), {
            "status": "verified", "files": [g.path for g in guides],
            "sha256": [g.digest for g in guides], "user_steps": [2] * len(guides),
        })
        for removed in ("# 数据报告", "文末要求", "示例", digest, self.content):
            with self.subTest(removed=removed[:10]):
                # A subsequent user turn cannot rescue a truncated initial prompt.
                self.write_trajectory(self.root, prompt.replace(removed, "", 1), later=prompt)
                with self.assertRaisesRegex(ValueError, "verification failed"):
                    verify_report_guides(self.root, guides)
                self.assertEqual(json.loads(receipt.read_text())["status"], "failed")
                self.assertNotIn("sensitive command", receipt.read_text())
                self.assertNotIn("文末要求", receipt.read_text())

    def test_complete_trajectory_cannot_mask_a_truncated_first_request(self):
        guides = report_guides([self.skill])
        prompt = self.remote_prompt([self.skill])
        self.write_trajectory(self.root, prompt)
        request = self.root / "agent/episode-0/debug.json"
        with self.assertRaisesRegex(ValueError, "unreadable first model request"):
            verify_report_guides(self.root, guides, require_request=True)
        request.parent.mkdir()
        for body in (prompt, prompt.replace("示例", "", 1), prompt[:-180], prompt[1000:]):
            messages = [{"role": "user", "content": body}]
            if body != prompt:
                messages.extend([{"role": "assistant", "content": "later"}, {"role": "user", "content": prompt}])
            request.write_text(json.dumps({"request": {"messages": messages}}))
            if body == prompt:
                verify_report_guides(self.root, guides)
            else:
                with self.assertRaisesRegex(ValueError, "first model request"):
                    verify_report_guides(self.root, guides)
            receipt = json.loads((self.root / "report-guide.json").read_text())
            self.assertEqual(receipt["request_verified"], body == prompt)

    def test_each_document_must_reach_first_request(self):
        guides = report_guides([self.skill])
        prompt = self.remote_prompt([self.skill])
        self.write_trajectory(self.root, prompt)
        request = self.root / "agent/episode-0/debug.json"
        request.parent.mkdir()
        for guide in guides:
            with self.subTest(path=guide.path):
                messages = [
                    {"role": "user", "content": prompt.replace(guide.instruction, "")},
                    {"role": "assistant", "content": "continue"},
                    {"role": "user", "content": guide.instruction},
                ]
                request.write_text(json.dumps({"request": {"messages": messages}}))
                with self.assertRaisesRegex(ValueError, guide.path):
                    verify_report_guides(self.root, guides, require_request=True)

    async def test_local_missing_trajectory_keeps_artifact_and_blocks_return(self):
        directory = self.root / "trial"
        directory.mkdir()
        artifact = directory / "report.html"
        artifact.write_text("<html>raw output</html>")
        with patch("harbor.trial.trial.Trial.create") as create:
            trial = create.return_value
            trial.paths.trial_dir = directory
            trial.run.return_value.exception_info = None
            with self.assertRaisesRegex(ValueError, "missing or unreadable trajectory"):
                await run(self.case, self.root, {
                    "agent": "terminus-2", "api_key_env": "TEST_KEY", "max_turns": 10,
                }, "model", "https://example.test/v1", [self.skill])
        self.assertTrue(artifact.is_file())
        self.assertEqual(json.loads((directory / "report-guide.json").read_text())["status"], "failed")

    async def test_remote_only_accepts_verified_downloads_using_staged_snapshot(self):
        trials = tuple(Trial(i, "tests", self.case, f"ava-{i}", (self.skill,), self.root / str(i)) for i in (1, 2))
        status = RunStatus(self.root / "status.json", "akernel", list(trials), concurrency=2, capacity=2)

        async def fake_cli(*args, **kwargs):
            job = json.loads(Path(args[-1]).read_text())
            self.assertEqual(job["agents"][0]["kwargs"], {"record_terminal_session": False})
            self.guide.write_text("运行中修改的文档")
            for index, task in enumerate(sorted(Path(job["tasks"]["path"]).iterdir()), 1):
                download = Path(job["output_dir"]) / f"download-{index}"
                (download / "artifacts").mkdir(parents=True)
                (download / "artifacts/report.html").write_text("<html>raw output</html>")
                (download / "result.json").write_text('{"exception_info":null}')
                (download / "ant-harbor-meta.json").write_text(json.dumps({
                    "task": task.name, "trial_id": index, "status": "COMPLETED", "downloaded": True,
                }))
                if index == 1:
                    prompt = (task / "instruction.md").read_text()
                    self.write_trajectory(download, prompt)
                    request = download / "agent/episode-0/debug.json"
                    request.parent.mkdir()
                    request.write_text(json.dumps({"request": {"messages": [{"role": "user", "content": prompt}]}}))
            process = AsyncMock()
            process.stdout.__aiter__.return_value = []
            process.wait.return_value = 0
            return process

        config = {
            "cli": "fake", "agent": "terminus-2", "api_key_env": "TEST_KEY",
            "poll_interval": 3, "heartbeat_interval": 5,
        }
        with patch("asyncio.create_subprocess_exec", side_effect=fake_cli):
            results = await run_batch(trials, 1, self.root, config, "model", "https://example.test/v1", status)
        self.assertEqual(results[1].report, "<html>raw output</html>")
        self.assertIn("verification failed", results[2].error)
        self.assertFalse(results[2].report)
        for index, expected in ((1, "verified"), (2, "failed")):
            directory = Path(results[index].remote["directory"])
            self.assertEqual(json.loads((directory / "report-guide.json").read_text())["status"], expected)
            self.assertTrue((directory / "artifacts/report.html").is_file())
