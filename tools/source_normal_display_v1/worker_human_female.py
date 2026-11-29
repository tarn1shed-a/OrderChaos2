"""New publication wrapper around the exact existing HumanF entry start.

The original start retains its own HERE, immutable worker/config and loader.
Only assembly hooks are added through the existing checked source_method.
"""
from pathlib import Path
import hashlib
import sys

ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'tools')]
ORIGINAL_SHA='11aae05a4ce042aa03432cfd9395646c003b75c22b230764b0078e8bb89d6883'


def start(config):
    from source_gather_seed_v1 import worker_native_init_v1 as original
    if hashlib.sha256(Path(original.__file__).read_bytes()).hexdigest()!=ORIGINAL_SHA:
        raise ValueError('Exact original HumanF native initialization entry required')
    from female_air_null.source import source_method
    from source_gather_frame_v1.hook import stderr_gather_fault
    from source_normal_display_v1.publish import HumanFemaleDisplayPublication,human_female_before_request
    displays=[]
    def attach_display(engine,lifetime):
        displays.append(HumanFemaleDisplayPublication(engine,lifetime,on_fault=stderr_gather_fault))
    bind=('life=GatherReadLifetimes(e);ACTIVE.append(life);return life',
          'life=GatherReadLifetimes(e);ACTIVE.append(life);attach_display(e,life);return life',1)
    changes=[
        ('q=runtime_for(e).unwrap(json.loads(line))',
         'human_female_before_request(e);q=runtime_for(e).unwrap(json.loads(line))',1),
        (' changed=[',' changed=['+repr(bind)+',',1),
        ("'attach':attach,'runtime_for':runtime_for,'reclaim_hf_idle':reclaim_hf_idle}",
         "'attach':attach,'runtime_for':runtime_for,'reclaim_hf_idle':reclaim_hf_idle,'human_female_before_request':human_female_before_request}",1),
        ("{'reclaim_hf_idle':reclaim_hf_idle}",
         "{'reclaim_hf_idle':reclaim_hf_idle,'attach_display':attach_display,'human_female_before_request':human_female_before_request}",1),
    ]
    # original.start globals keep source_gather_seed_v1.HERE and its root; the
    # new module directory is never substituted for the old support directory.
    wrapped,_=source_method(original.start,changes,{
        'attach_display':attach_display,'human_female_before_request':human_female_before_request})
    try:return wrapped(config)
    finally:
        for display in displays:display.close()


if __name__=='__main__':start(sys.argv[1])
