import test from "node:test";
import assert from "node:assert/strict";
import {simulate, sweep, signal} from "../simulator/version1/analysis.js";
import {convert} from "../simulator/version1/solver.js";
import {Vector} from "../simulator/version1/maths.js";
import {FixedVoltage, VoltageSource, CurrentSource, SignalGenerator, Capacitor, Diode, Resistor, Wire} from "../simulator/version1/canvasComponents.js";

const p=(x,y=0)=>new Vector(x,y);
const fixed=(x,v=0)=>new FixedVoltage("rail",p(x),0,0,v);
const r=(x,ohms=1000)=>new Resistor("R",p(x),0,0,ohms);
const near=(actual,expected,eps=1e-9)=>assert.ok(Math.abs(actual-expected)<eps,`${actual} vs ${expected}`);
function rc(){
    const source=new SignalGenerator("input",p(0),0,0,"step");
    source.delay=.001;source.final=5;
    return [source,r(5),new Capacitor("C",p(10),0,0,1e-6),fixed(0),fixed(15)];
}
test("voltage divider, source polarity and branch currents",()=>{
    const parts=[new VoltageSource("s",p(0),0,0,10),r(5),r(10),fixed(0),fixed(15)];
    const {samples:[s],net}=simulate(parts);
    near(s.volts[net.terminals.get(parts[2])[0]],5);
    s.currents.forEach(i=>near(i,.005));
});
test("capacitor step response and current continuity",()=>{
    const parts=rc(), {net,samples}=simulate(parts,.004,4000), out=net.terminals.get(parts[2])[0];
    near(samples[999].volts[out],0);
    near(samples[2000].volts[out],5*(1-Math.exp(-1)),.005);
    near(samples[2000].currents[1],samples[2000].currents[2]);
});
test("RC cutoff has -45 degrees phase and 1/sqrt(2) magnitude",()=>{
    const parts=rc(), f=1/(2*Math.PI*.001);
    const {net,samples:[s]}=sweep(parts,parts[0],f,10*f,2);
    const i=net.terminals.get(parts[2])[0];
    near(s.volts[i],.5);near(s.voltsIm[i],-.5);
    near(s.currents[1],s.currents[2]);near(s.currentsIm[1],s.currentsIm[2]);
});
test("resistor-fed diode in forward conduction, blocking and reverse breakdown",()=>{
    for(const v of [5,-2,-12]){
        const {samples:[s]}=simulate([fixed(0,v),r(0),new Diode("d",p(5),0,0),fixed(9)]);
        near(s.currents[0],s.currents[1],1e-8);
        if(v===-2) near(s.currents[0],0);
        else assert.ok(Math.sign(s.currents[1])===Math.sign(v));
    }
});
test("current-driven diode",()=>{
    const {samples:[s]}=simulate([new CurrentSource("i",p(0),0,0,.001),new Diode("d",p(5),0,0),fixed(0),fixed(9)]);
    near(s.currents[1],.001,1e-8);
});
test("one-pin generator and imposed-current generator",()=>{
    const driven=new SignalGenerator("rail",p(0),0,0,"step","fixed voltage");
    driven.final=3;
    near(simulate([driven,r(0),fixed(5)]).samples[0].currents[1],.003);
    const source=new SignalGenerator("i",p(0),0,0,"step","current");source.final=.002;
    near(simulate([source,r(5),fixed(0),fixed(10)]).samples[0].volts[1],2);
});
test("generator waveform samples",()=>{
    const g=new SignalGenerator("g",p(0),0,0);
    for(const [wave,time,expected] of [["sine",.25,1],["saw",.25,-.5],["square",.75,0],["triangle",.5,1],["pulse",.25,1],["step",0,1]]){
        g.waveform=wave;near(signal(g,time),expected);
    }
});
test("T-junctions connect on one layer and crossings stay independent",()=>{
    const w=(x,y,X,Y,z=0)=>new Wire(new Vector(x,y,z),new Vector(X,Y,z));
    const parts=[w(0,0,10,0),w(5,0,5,3),w(7,-2,7,2),w(5,0,5,3,1)];
    const {terminals}=convert(parts), ids=parts.map(c=>terminals.get(c)[0]);
    assert.equal(ids[0],ids[1]);assert.notEqual(ids[0],ids[2]);assert.notEqual(ids[0],ids[3]);
});
test("unreferenced and contradictory circuits report errors",()=>{
    assert.throws(()=>simulate([r(0)]),/ground/);
    assert.throws(()=>simulate([fixed(0,1),fixed(0,2)]),/Conflicting/);
    assert.throws(()=>simulate([r(0),fixed(15)]),/unique/);
});
test("capacitor-only DC path starts at the entered voltage and integrates imposed current",()=>{
    const cap=new Capacitor("C",p(5),0,0,1e-6);
    cap.initialVoltage=2;
    const source=new CurrentSource("i",p(0),0,0,1e-3);
    const parts=[source,cap,fixed(0),fixed(10)];
    const {net,samples}=simulate(parts,.001,100,true);
    const out=net.terminals.get(cap)[0];
    near(samples[0].volts[out],2);near(samples[100].volts[out],3);
    near(samples[0].currents[1],.001);
    const response=sweep(parts,source,1000,10000,2).samples[0];
    near(response.voltsIm[out],-1/(2*Math.PI*1000*1e-6));
});
