"""Harbor agent: stock Pi plus our routing plugin (config "Best").

Harbor 0.28.0's Pi adapter only passes --extension for its own MCP and
max-turns helpers, so this subclass:
  1. after Pi is installed, copies extension/, policy/ and config/ into the
     task container under /tmp/route (outside the graded repo), and
  2. adds `--extension /tmp/route/extension/index.ts` to Pi's command line.

Select the router as the model: `-m route/auto`. Everything else (key,
trace dir, engine) comes in as agent env, e.g.
  --ae OPENROUTER_API_KEY=... --ae ROUTE_TRACE_DIR=/logs/agent/route-traces

Run from the repo root so this module imports:
  harbor run -a harbor_agent.routed_pi:RoutedPi -m route/auto ...
"""

from pathlib import Path
from typing import override

from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment

REPO = Path(__file__).resolve().parent.parent
REMOTE = "/tmp/route"
EXTENSION_ENTRY = f"{REMOTE}/extension/index.ts"


class RoutedPi(Pi):
    @override
    async def install(self, environment: BaseEnvironment) -> None:
        await super().install(environment)
        await self.exec_as_root(environment, command=f"mkdir -p {REMOTE}")
        for part in ("extension", "policy", "config"):
            await environment.upload_dir(REPO / part, f"{REMOTE}/{part}")
        # The agent user must be able to read the plugin; it never writes there.
        await self.exec_as_root(environment, command=f"chmod -R a+rX {REMOTE}")

    @override
    def build_cli_flags(self) -> str:
        base = super().build_cli_flags()
        return f"--extension {EXTENSION_ENTRY}" + (f" {base}" if base else "")
