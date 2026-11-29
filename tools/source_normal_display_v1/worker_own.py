"""New Web publication entry over the unchanged portable own8 configuration.

The old cfg and its original worker path remain byte/SHA validated. This real
new process entry chooses the new publication assembly explicitly; it never
claims to be the frozen worker or changes a private projection/recipe.
"""
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'tools')]


def start(config):
    from world_latest_delivery_v1.portable import validate_config
    cfg=validate_config(config)
    if cfg['worker']!=str(ROOT/'tools/world_latest_delivery_v1/worker.py'):
        raise ValueError('Original common normal worker configuration required')
    from source_normal_display_v1.runtime_own import start as published_start
    return published_start(config)


if __name__=='__main__':start(sys.argv[1])
