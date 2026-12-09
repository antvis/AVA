from pathlib import Path

from harbor.models.trial.config import (
    AgentConfig,
    EnvironmentConfig,
    TaskConfig,
    TrialConfig,
    VerifierConfig,
)
from harbor.trial.trial import Trial

REPORT_PATH = "/app/report.html"


async def run(
    task: Path,
    trial_dir: Path,
    config: dict,
    model: str,
    base_url: str,
    skills: list[Path],
) -> str:
    trial = await Trial.create(
        TrialConfig(
            task=TaskConfig(path=task),
            trials_dir=trial_dir,
            trial_name="harbor",
            agent=AgentConfig(
                name=config["agent"],
                model_name=model if model.startswith("openai/") else f"openai/{model}",
                base_url=base_url,
                model_api_key_name=config["api_key_env"],
                skills=skills,
                kwargs={
                    "max_turns": config["max_turns"],
                    "record_terminal_session": False,
                },
            ),
            environment=EnvironmentConfig(type="docker"),
            verifier=VerifierConfig(disable=True),
            artifacts=[REPORT_PATH],
            extra_instruction_paths=[skill / "SKILL.md" for skill in skills],
            extra_instructions=(
                [
                    "The skill instructions above are active for this task. Resolve their relative "
                    "references using the installed SKILL.md locations in the available skills list."
                ]
                if skills
                else []
            ),
        )
    )
    result = await trial.run()
    if result.exception_info:
        raise RuntimeError(
            f"Harbor reported {result.exception_info.exception_type}. See {trial.paths.trial_dir}."
        )
    report = trial.paths.host_artifact_path("main", REPORT_PATH)
    return report.read_text(encoding="utf-8") if report.is_file() else ""
