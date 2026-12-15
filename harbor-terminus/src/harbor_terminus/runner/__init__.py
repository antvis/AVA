from pathlib import Path

from .report_guide import report_guides, verify_report_guides

REPORT_PATH = "/app/report.html"
SKILL_HINT = (
    "The skill instructions above are active for this task. Resolve their relative "
    "references using the installed SKILL.md locations in the available skills list."
)


def agent_kwargs(config: dict) -> dict:
    # Omit max_turns to use Terminus' own stopping behavior. Zero would run no turns.
    kwargs = {"record_terminal_session": False}
    if config.get("max_turns") is not None:
        kwargs["max_turns"] = config["max_turns"]
    return kwargs


async def run(
    task: Path,
    trial_dir: Path,
    config: dict,
    model: str,
    base_url: str,
    skills: list[Path],
    instruction_file: Path | None = None,
) -> str:
    from harbor.models.trial.config import (
        AgentConfig,
        EnvironmentConfig,
        TaskConfig,
        TrialConfig,
        VerifierConfig,
    )
    from harbor.trial.trial import Trial

    instruction_paths = [skill / "SKILL.md" for skill in skills]
    if instruction_file:
        instruction_paths.append(instruction_file)

    guides = report_guides(skills)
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
                kwargs=agent_kwargs(config),
            ),
            environment=EnvironmentConfig(type="docker"),
            verifier=VerifierConfig(disable=True),
            artifacts=[REPORT_PATH],
            extra_instruction_paths=instruction_paths,
            extra_instructions=[*(guide.instruction for guide in guides), SKILL_HINT] if skills else [],
        )
    )
    result = await trial.run()
    if result.exception_info:
        raise RuntimeError(
            f"Harbor reported {result.exception_info.exception_type}. See {trial.paths.trial_dir}."
        )
    verify_report_guides(trial.paths.trial_dir, guides)
    report = trial.paths.host_artifact_path("main", REPORT_PATH)
    return report.read_text(encoding="utf-8") if report.is_file() else ""
