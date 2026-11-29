"""P2 candidate: trusted completed normal operations, no new native algorithm.

No stdin loop/clock/actor registry is copied. The existing reader and actual
owner ports are reused. Receipt construction alone is never called readiness.
"""
import copy,threading
from types import MethodType
from source_normal_display_state import CompletedNormalTick,prepare_normal_display_state

class CompletedOperationCut:
    def __init__(self,on_fault):
        if not callable(on_fault):raise ValueError('Private observation fault callback required')
        self.thread=threading.get_ident();self.closed=False;self.pending=None;self.latest=None
        self.readers={};self.fault=on_fault
    def begin(self):
        self.latest=None
        if self.closed or threading.get_ident()!=self.thread:raise ValueError('Closed or cross-thread observation owner')
        if self.pending is not None:raise ValueError('Nested outer normal operation')
        self.pending=object();return self.pending
    def abort(self,token):
        self.latest=None
        if self.pending is token:self.pending=None
    def reader(self,engine,owner):
        key=id(engine);row=self.readers.get(key)
        if row is None:
            reader=prepare_normal_display_state(engine,read_owner=owner,read_completed_tick=self.completed)
            row=(engine,reader);self.readers[key]=row
        if row[0]is not engine:raise ValueError('Changed engine identity')
        return row[1]
    def completed(self,identity):
        r=self.latest
        return r if r is not None and r.identity==identity else None
    def commit(self,token,engine,owner,payload,result):
        if self.closed or threading.get_ident()!=self.thread or self.pending is not token:raise ValueError('Current successful operation token required')
        identity=payload['identity'];scope=owner(identity);human=engine.humans[identity]
        if (not isinstance(scope,dict)or set(scope)!={'owner','epoch','active'}or scope['active']is not True or type(scope['epoch'])is not int or scope['epoch']<0 or isinstance(scope['owner'],(type(None),str,int,float,bool,bytes,bytearray,list,dict,tuple,set))):raise ValueError('Actual existing native owner required')
        if engine.actors.get(identity)is not human['actor']:raise ValueError('Native actor changed before observation')
        ms=payload['milliseconds'];tv=tuple(payload['timeval'])
        if type(ms)is not int or not 1<=ms<=1000 or tv!=tuple(engine.source_timeval):raise ValueError('Actual successful tick time differs')
        receipt=CompletedNormalTick(engine,identity,human['actor'],human['q'],result['sourceAnimation'],token,scope['owner'],scope['epoch'],ms,tv)
        self.reader(engine,owner);self.latest=receipt;self.pending=None
        return receipt
    def note(self,error):
        try:self.fault({'where':'normal-completed-observation','error':str(error),'observationOnly':True})
        except Exception:pass
    def after_success(self,token,engine,owner,payload,result):
        try:return self.commit(token,engine,owner,payload,result)
        except Exception as error:self.abort(token);self.note(error);return None
    def read(self,identity,source_animation):
        receipt=self.completed(identity)
        if receipt is None:raise ValueError('No current successful normal operation for identity')
        row=self.readers.get(id(receipt.engine))
        if row is None or row[0]is not receipt.engine:raise ValueError('Actual reader engine owner absent')
        return row[1].read(identity,source_animation,completed_tick=receipt)
    def close(self):
        if self.closed:return False
        self.closed=True;self.pending=None;self.latest=None
        for _,reader in self.readers.values():reader.close()
        self.readers.clear();return True


def with_normal_operation_observer(base,*,on_fault):
    """Wrap the existing own8 RPC class; no engine is prepared by observation.

    Only the outer trusted timeval envelope is a publish point. Recursive calls
    remain normal dispatch. All finally blocks and actual carrier _pull have
    returned before commit; every new outer request retires the previous cut.
    """
    if not all(callable(getattr(base,n,None))for n in('request','read_scope','dispose')):raise ValueError('Actual normal-readable runtime adapter required')
    class NormalObserved(base):
        def __init__(self,*args,**kwargs):
            self.normal_operation_cut=CompletedOperationCut(on_fault);self.normal_operation_depth=0
            super().__init__(*args,**kwargs)
        def request(self,operation,data):
            if self.normal_operation_depth:return super().request(operation,data)
            cut=self.normal_operation_cut;token=cut.begin();self.normal_operation_depth=1
            before=getattr(self,'transfer_count',None)
            try:result=super().request(operation,data)
            except BaseException:cut.abort(token);raise
            finally:self.normal_operation_depth=0
            try:
                # Interpretation occurs only after the original method succeeds.
                if operation=='withOwnSourceTimeval'and isinstance(data,dict)and data.get('operation')=='tick':
                    payload=data['data'];key=payload['bodyKey'];engine=self.engines[key]
                    if self.operation_timeval is not None or type(before)is not int or self.transfer_count!=before+1:raise ValueError('Whole outer tick/carrier pull did not reach its exact successful cut')
                    transfer=self.global_transfers[-1]
                    if transfer['sequence']!=self.transfer_count or transfer['key']!=key:raise ValueError('Successful pull belongs to another actual engine')
                    if self.source_runtime is None or self.runtime_bindings[key]['lastRNG']!=self.source_runtime['rng']:raise ValueError('Actual successful carrier is absent')
                    cut.after_success(token,engine,self.read_scope,payload,result)
                else:cut.abort(token)
            except Exception as error:cut.abort(token);cut.note(error)
            return result
        def read_normal_display_state(self,identity,source_animation):
            return self.normal_operation_cut.read(identity,source_animation)
        def dispose(self):
            self.normal_operation_cut.close();return super().dispose()
    return NormalObserved


class HumanFemaleNormalObserver:
    """Same loaded HF engine and its real GatherReadLifetimes.scope.

    These are existing public engine entry calls. Nested water/scope helpers
    called by tick are not treated as another operation; no carrier is added.
    """
    METHODS=('tick_own','fresh_actor','disconnect','press_event','water_state')
    def __init__(self,engine,*,read_owner,on_fault):
        if not callable(read_owner):raise ValueError('Actual HF native lifetime port required')
        self.engine=engine;self.owner=read_owner;self.cut=CompletedOperationCut(on_fault);self.depth=0;self.original={};self.installed={}
        for name in self.METHODS:
            fn=getattr(engine,name)
            if not callable(fn):raise ValueError('Existing native method required')
            self.original[name]=fn
            def wrapper(current,*args,_name=name,**kwargs):return self.invoke(_name,args,kwargs)
            value=MethodType(wrapper,engine);self.installed[name]=value;setattr(engine,name,value)
    def before_request(self):
        # Worker integration calls this BEFORE its existing unwrap/validation.
        # Invalid clock/envelope requests must also revoke an older observation.
        if self.depth or self.cut.pending is not None:raise ValueError('HF request began during active native call')
        self.cut.latest=None
    def invoke(self,name,args,kwargs):
        original=self.original[name]
        if self.depth:return original(*args,**kwargs)
        token=self.cut.begin();self.depth=1
        try:result=original(*args,**kwargs)
        except BaseException:self.cut.abort(token);raise
        finally:self.depth=0
        if name=='tick_own':
            try:
                payload=args[0]if args else kwargs['d']
                self.cut.after_success(token,self.engine,self.owner,payload,result)
            except Exception as error:self.cut.abort(token);self.cut.note(error)
        else:self.cut.abort(token)
        return result
    def read(self,identity,source_animation):return self.cut.read(identity,source_animation)
    def close(self):
        if not self.cut.close():return False
        for name,wrapper in self.installed.items():
            if getattr(self.engine,name)is wrapper:setattr(self.engine,name,self.original[name])
        self.original.clear();self.installed.clear();self.engine=None;self.owner=None
        return True
