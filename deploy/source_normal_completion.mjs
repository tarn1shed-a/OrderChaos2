// Original 32b210 / 32b24c data effects, in source instruction order.
// This does not call a callback, touch a native queue, choose a next action,
// advance a clock or qualify an actor. The trusted caller still owns those.
const byte=v=>Number.isInteger(v)&&v>=0&&v<=255;
export function originalNormalCompletion(input){
 if(!input||Object.getPrototypeOf(input)!==Object.prototype||
    Object.keys(input).sort().join(',')!=='channel,countByte,queueFlagByte,requestFlagsU32'||
    !Object.values(Object.getOwnPropertyDescriptors(input)).every(d=>Object.hasOwn(d,'value'))||
    ![0,1].includes(input.channel)||!byte(input.countByte)||!byte(input.queueFlagByte)||
    !Number.isInteger(input.requestFlagsU32)||input.requestFlagsU32<0||input.requestFlagsU32>0xffffffff)
  throw Error('Explicit original channel, count byte, request uint32 and queue flag byte required');
 const {channel,countByte,requestFlagsU32}=input;
 const signed=countByte<128?countByte:countByte-256,offset=channel===0?0x10:0x14,writes=[];
 let value=input.queueFlagByte;
 // Channel 0 uses LDRSB/CBZ. Channel 1 first uses LDRB/CMP/B.LO.
 if(channel===0?countByte!==0:countByte>=2){
  if((requestFlagsU32&0x10)===0){value|=1;writes.push({offset,size:1,value});}
  // Only this second test in channel 1 sign-extends the count byte.
  if((requestFlagsU32&0x30)===0&&signed>=channel+1){value|=0x10;writes.push({offset,size:1,value});}
 }
 return {queueFlagByte:value,writes};
}
