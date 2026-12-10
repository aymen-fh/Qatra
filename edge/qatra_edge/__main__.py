"""python -m qatra_edge   (SIMULATE_HARDWARE=true by default: whole farm on a laptop, no hardware, no broker)"""
import asyncio
import os

import uvicorn

from qatra_edge.app import Edge, create_api
from qatra_edge.config import EdgeConfig


async def main() -> None:
    cfg = EdgeConfig.from_env()
    edge = Edge(cfg)
    await edge.start(run_sim_loops=cfg.simulate_hardware)
    server = uvicorn.Server(uvicorn.Config(create_api(edge), host=os.getenv("EDGE_API_HOST", "127.0.0.1"), port=int(os.getenv("EDGE_API_PORT", "8100"))))
    await server.serve()


if __name__ == "__main__":
    asyncio.run(main())
