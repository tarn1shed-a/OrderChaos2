"""Actual-layout host controls; native instruction/pose checks stay private."""
import copy,struct,unittest
from types import SimpleNamespace
from source_normal_marker_projection import projection

class Fixture:
 def __init__(self,storage=3,times=(0,15,30),names=None):
  self.raw={};self.source=0x4000;self.marker=0x3000;self.provider=0x2000;self.queue=0x1000;self.actor=0x7000;self.application=0x10000
  self.engine=SimpleNamespace(profile={'sha256':'a'*64},own_marker_source=self.source,own_marker_load={'nativeReader':'148daa8','markerSource':self.source},application_port={'address':self.application})
  self.receipt=SimpleNamespace(queue={'engine':self.queue},actor={'address':self.actor})
  self.binding={'objectKind':'original-marker-interval','notifyFunction':'0x32b290','providerFunction':'0x32b290','sameQueue':True,'providerSameQueue':True}
  self.clock={'rangeStartMs':0.0,'rangeEndMs':1000.0,'rangeStartBits':'00000000','rangeEndBits':'447a0000'}
  self.put(self.queue+0x88,'Q',self.provider);self.put(self.queue+0xe0,'Q',self.provider);self.put(self.provider,'5Q',0x240db50,1,0x9188dc,self.actor,0)
  self.put(self.marker+0x48,'Q',self.source);self.put(self.source,'3IiIi',storage,1,len(times),32,0,64)
  code={1:'B',3:'H',4:'i'}[storage];self.put(self.source+44,str(len(times))+code,*times);self.put(0x1f2e9e8,'d',0.030000001144409223)
  self.put(0x2528e08,'Q',self.application);self.put(self.application+0x5580,'Q',0)
  self.names=names or ['audio-1-sfx_footstep_%s']*len(times)
  for i,name in enumerate(self.names):
   descriptor=self.source+84+i*8;value=self.source+0x200+i*8;string=self.source+0x400+i*256
   self.put(descriptor,'Ii',1,value-descriptor-4);self.put(value,'Q',string);self.write(string,(name.encode()+b'\0').ljust(160,b'\0'))
 def write(self,p,b):self.raw.update({p+i:v for i,v in enumerate(b)})
 def put(self,p,fmt,*values):self.write(p,struct.pack('<'+fmt,*values))
 def memory(self,p,n):return bytes(self.raw[p+i]for i in range(n))
 def read(self,kind='current',channel=0):return projection(self.engine,self.receipt,channel,kind,self.marker,self.binding,self.clock,self.memory)

class MarkerProjectionTests(unittest.TestCase):
 def test_native_layout_audio_branch_is_readonly_and_keeps_actual_source_identity(self):
  f=Fixture();before=copy.deepcopy(f.raw);r=f.read();self.assertEqual(r['policy'],'original-audio-unregistered-bank');self.assertEqual(r['eventCount'],3);self.assertEqual(r['motionSHA256'],'a'*64);self.assertEqual(f.raw,before)
 def test_original_time_encodings_are_grouped_by_format(self):
  for kind,times in [(1,(0,15,30)),(3,(0,15,30)),(4,(0,500,1000))]:
   with self.subTest(kind=kind):self.assertEqual(Fixture(kind,times).read()['eventCount'],3)
 def test_quantized_interval_does_not_admit_unrelated_outside_markers(self):
  f=Fixture(names=['camera-unknown','audio-2-sfx_footstep_%s','audio-100-impact']);f.clock.update(rangeStartMs=400.0,rangeEndMs=600.0,rangeStartBits='43c80000',rangeEndBits='44160000');self.assertEqual(f.read()['eventCount'],1)
 def test_unknown_event_classes_do_not_gain_projection(self):
  for name in ['camera-foo','audio-100-impact','audio-0-bad name','audi-0-typo','audio-0-'+('x'*160)]:
   with self.subTest(name=name):self.assertIsNone(Fixture(names=[name]*3).read())
 def test_previous_child_null_notify_is_the_original_early_return(self):
  f=Fixture();f.binding.update(notifyFunction=None,providerFunction=None,sameQueue=False,providerSameQueue=False);self.assertEqual(f.read('previous')['policy'],'cleared-original-marker');self.assertEqual(f.read('previous')['eventCount'],0)
 def test_previous_child_does_not_retain_an_active_provider(self):self.assertIsNone(Fixture().read('previous'))
 def test_provider_must_be_the_actual_same_actor_original_callback(self):
  for at,fmt,value in [(0,'Q',0x1234),(16,'Q',0x918738),(24,'Q',0x7777),(32,'Q',1)]:
   f=Fixture();f.put(f.provider+at,fmt,value);self.assertIsNone(f.read())
 def test_channel_and_queue_binding_are_not_inferred(self):
  for change in [{'notifyFunction':'0x32b2e0'},{'sameQueue':False},{'providerSameQueue':False},{'objectKind':'unsupported'}]:
   f=Fixture();f.binding.update(change);self.assertIsNone(f.read())
  f=Fixture();f.binding.update(notifyFunction='0x32b2e0',providerFunction='0x32b2e0');self.assertEqual(f.read(channel=1)['eventCount'],3)
 def test_actual_application_must_have_the_original_unregistered_audio_bank(self):
  f=Fixture();f.put(f.application+0x5580,'Q',1);self.assertIsNone(f.read());f=Fixture();f.engine.application_port['address']+=1;self.assertIsNone(f.read())
 def test_marker_source_must_match_the_original_loaded_bank(self):
  f=Fixture();f.engine.own_marker_source+=8;self.assertIsNone(f.read());f=Fixture();f.engine.own_marker_load['nativeReader']='other';self.assertIsNone(f.read())
 def test_empty_source_is_a_distinct_original_early_return(self):
  f=Fixture();f.put(f.marker+0x48,'Q',0);f.engine.own_marker_source=0;f.engine.own_marker_load['markerSource']=0;self.assertEqual(f.read()['policy'],'empty-original-marker-source')
 def test_uncovered_table_shapes_and_unsorted_times_are_refused(self):
  for at,fmt,value in [(0,'I',2),(4,'I',2),(8,'I',4097)]:
   f=Fixture();f.put(f.source+at,fmt,value);self.assertIsNone(f.read())
  self.assertIsNone(Fixture(times=(30,15,0)).read());self.assertIsNone(Fixture(4,(-1,0,1)).read());f=Fixture();f.put(0x1f2e9e8,'d',.03);self.assertIsNone(f.read())
if __name__=='__main__':unittest.main()
