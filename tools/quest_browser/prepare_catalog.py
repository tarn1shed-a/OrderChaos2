"""Read original task references for the local workbench; never execute rules.

Full rows, strings and generated catalogues stay in ignored private storage.
Reuse the established table, dependency, objective and dialogue readers.
"""
import argparse
import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
from map_loading_evidence import Sources
from skill_attachments import decode_ftable
from skill_icons import decode_localized_names
from ordinary_mainline_evidence import id_list, references, objective_refs, dialogue_refs
from tutorial_npc_inventory import selected_names

TABLES = {
    'quests': 'entry', 'quest_objective': 'id', 'quest_objective_logic': 'id',
    'quest_reward_item': 'id', 'quest_logic_item': 'id', 'quests_zones': 'ID',
    'creature_proto': 'entry', 'creature_spawns': 'id', 'creature_appearance': 'entry',
    'npc_interactive': 'id', 'chat_menu': 'id', 'chat_menu_option': 'id',
    'chat_menu_require': 'id', 'chat_menu_display_filter': 'id',
}
TEXT_FIELDS = ('Title', 'Details', 'Objectives', 'Logtext', 'CompletionText', 'IncompleteText', 'EndText')

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def group(rows, key):
    result = defaultdict(list)
    for row in rows:
        result[row[key]].append(row)
    return result

def names_with_gaps(raw, identifiers):
    """Keep strict decoding; isolate malformed/missing requested source names."""
    names, gaps = {}, []
    def read(wanted):
        if not wanted:
            return
        try:
            values, _ = selected_names(raw, wanted)
            names.update(values)
        except (UnicodeDecodeError, ValueError) as error:
            if len(wanted) == 1:
                gaps.append({'textId': wanted[0], 'reason': str(error)})
            else:
                middle = len(wanted)//2
                read(wanted[:middle]); read(wanted[middle:])
    read(sorted(set(identifiers)-{0}))
    return names, gaps

def prepare(source, runtime, output):
    sources = Sources(source)
    tables = {name: decode_ftable(sources.read('tables/'+name+'.tbl'), key) for name,key in TABLES.items()}
    rows = {name: table['rows'] for name,table in tables.items()}
    quest_strings = decode_localized_names(sources.read('tables/String_Quest_zh.tbl'), 'SC')['values']
    chat_strings = decode_localized_names(sources.read('tables/String_Chat_Menu_zh.tbl'), 'SC')['values']
    def text(identifier):
        value = quest_strings.get(identifier) if identifier else None
        return {'id': identifier, 'value': value, 'missing': bool(identifier and value is None)}
    tasks, npc_quests = [], defaultdict(list)
    reward_items = group(rows['quest_reward_item'], 'quest_id')
    logic_items = group(rows['quest_logic_item'], 'quest_id')
    interactions = group(rows['npc_interactive'], 'quest')
    zones = {row['ID']:row for row in rows['quests_zones']}
    for quest in rows['quests']:
        ident = quest['entry']
        refs = objective_refs(ident, rows['quest_objective'], rows['quest_objective_logic'])
        for step in refs['steps']:
            step['text'] = text(step['objective']['text'])
        # Giver types remain explicit; a numeric match alone cannot make an NPC.
        npcs = [{'entry':quest[field+'GiverID'], 'relation':field+'GiverID', 'type':quest[field+'GiverType']}
                for field in ('Start','Finish') if quest[field+'GiverID'] and quest[field+'GiverType']==1]
        for ref in npcs:
            npc_quests[ref['entry']].append({'questId':ident,'relation':ref['relation']})
        task = {'id':ident,'raw':quest,'text':{field:text(quest[field]) for field in TEXT_FIELDS},
                **refs,'npcs':npcs,'rewardItems':reward_items[ident], 'logicItems':logic_items[ident],
                'interactions':interactions[ident],
                'zones':[zones[z] for z in {quest['start_zone'],quest['finish_zone']} if z in zones]}
        tasks.append(task)
    appearances = {row['entry']:row for row in rows['creature_appearance']}
    protos = {row['entry']:row for row in rows['creature_proto']}
    spawns = group(rows['creature_spawns'],'entry')
    name_raw = sources.read('tables/String_Creature_zh.tbl')
    names, name_gaps = names_with_gaps(name_raw, [appearances.get(i,{}).get('name',0) for i in npc_quests])
    npcs = []
    for ident, linked in npc_quests.items():
        proto, appearance = protos.get(ident), appearances.get(ident)
        menus, gaps = [], []
        try:
            for first in id_list(proto['chat_menu_ids'] if proto else ''):
                menus.append(dialogue_refs(first, rows['chat_menu'], rows['chat_menu_option'], rows['chat_menu_require'],chat_strings))
        except ValueError as error:
            gaps.append(str(error))
        name_id = appearance.get('name',0) if appearance else 0
        npcs.append({'id':ident,'name':{'id':name_id,'value':names.get(name_id)},'prototype':proto,
                     'appearance':appearance,'spawns':spawns[ident],'quests':linked,'dialogues':menus,'gaps':gaps})
    profile_path = runtime/'game-data/converted/ordinary-quests/profile.json'
    manifest = json.loads((runtime/'bundle-manifest.json').read_text())
    def runtime_pin(relative):
        pin = manifest['files'][relative];raw = (runtime/relative).read_bytes()
        if len(raw)!=pin['bytes'] or sha(raw)!=pin['sha256']:
            raise ValueError('Reviewed runtime task input changed: '+relative)
        return {'path':str((runtime/relative).resolve()),'bytes':len(raw),'sha256':sha(raw)}
    profile_pin = runtime_pin('game-data/converted/ordinary-quests/profile.json')
    collection_pin = runtime_pin('game-data/converted/source-quest461-channel-v1/execution.json')
    profile = json.loads(profile_path.read_text())
    # A fresh static catalogue does not authorize additional task executors.
    by_id = {t['id']:t for t in tasks}
    for q in profile['quests']:
        original = by_id[q['id']]
        if (q['title']!=original['text']['Title']['value'] or q['detail']!=original['text']['Details']['value']
            or any(q['reward'][key]!=original['raw'][field] for key,field in [('xp','RewXP'),('money','RewMoney'),('favor','RewFavor')])):
            raise ValueError('Reviewed execution profile no longer matches original task rows')
    core_files = ['deploy/ordinary_quests.mjs','deploy/quest_collection.mjs']
    root = TOOLS.parent
    data = {'format':'oc2-quest-workbench-catalog-v1','tasks':tasks,'edges':references(rows['quests']),'npcs':npcs,
            'nameGaps':name_gaps,'execution':{'profile':profile_pin,'collection':collection_pin,
                'cores':{name:sha((root/name).read_bytes()) for name in core_files}},
            'sourceProofs':sources.proofs,'tableProofs':{name:table['verification'] for name,table in tables.items()},
            'scope':{'staticReferencesAreNotEligibility':True,'originalServerRecovered':False,'playerStoresAccessed':False}}
    output.parent.mkdir(parents=True,exist_ok=True)
    with output.open('x') as file:
        file.write(json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n')
    return {'quests':len(tasks),'npcTemplates':len(npcs),'dependencyEdges':len(data['edges']),
            'nameGaps':len(name_gaps),'catalogueBytes':output.stat().st_size,'playerStoresAccessed':False}

if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,required=True)
    parser.add_argument('--runtime',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args = parser.parse_args()
    print(json.dumps(prepare(args.source,args.runtime,args.output)))
