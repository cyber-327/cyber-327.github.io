class Capture extends AudioWorkletProcessor {
  constructor(){super();this.buffer=new Float32Array(1024);this.used=0;}
  process(inputs){const a=inputs[0]?.[0];if(a)for(let i=0;i<a.length;i++){this.buffer[this.used++]=a[i];if(this.used===1024){this.port.postMessage(this.buffer,[this.buffer.buffer]);this.buffer=new Float32Array(1024);this.used=0;}}return true;}
}
registerProcessor('dc13-capture',Capture);
