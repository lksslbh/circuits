import { simulate, sweep } from "./analysis.js";

const colors = ["#74e6b1","#ffb868","#72c9ff","#ec9eff","#ff939e","#e5df78"];
const format = v => Number(v.toPrecision(5)).toString();
const hints = {
    edit:"Choose a probe to add measurements. Select a trace label to remove it.",
    node:"Click a terminal or wire to measure its voltage relative to ground.",
    diff:"Click the positive terminal or wire, then the reference terminal or wire.",
    current:"Click a component body. Positive current flows from its first terminal to its second.",
};

export function setupScope(parts, exampleCap) {
    const el = id => document.getElementById(id);
    const plot = el("plot"), mode = el("mode"), probe = el("probe");
    let data, first, traces = [], left = 0, right = 0, cursor = 0, anchor = null;
    function invalidate() {
        if (!data) return;
        data = null; first = null; probe.value = "edit"; anchor = null;
        plot.setAttribute("hidden",""); plot.replaceChildren(); el("reading").textContent = ""; el("traces").replaceChildren();
        el("hint").textContent = "Run again to update the measurements.";
        el("status").textContent = "Settings or circuit changed.";
    }
    function node(ref) { return data.net.terminals.get(ref.part)?.[ref.pin]; }
    function title(ref) { return "N" + (node(ref)+1); }
    function name(t) {
        if (t.unit === "A") return "I(" + t.part.name + " #" + (parts.indexOf(t.part)+1) + ")";
        return "V(" + title(t.a) + (t.b ? " − " + title(t.b) : "") + ")";
    }
    function value(t, sample) {
        const read = (volts,currents) => t.unit === "A" ? currents[t.index] : volts[node(t.a)] - (t.b ? volts[node(t.b)] : 0);
        const re = read(sample.volts,sample.currents);
        if (!sample.voltsIm) return re;
        const im = read(sample.voltsIm,sample.currentsIm);
        return phaseDisplay() ? Math.atan2(im,re)*180/Math.PI : Math.hypot(re,im);
    }
    const phaseDisplay = () => mode.value==="ac" && el("ac-display").value==="Phase";
    const unitOf = trace => phaseDisplay() ? "°" : trace.unit;
    const xLabel = sample => mode.value==="ac" ? format(sample.frequency)+" Hz" : format(sample.time)+" s";
    function updateReading() {
        const sample = data.samples[cursor];
        el("reading").textContent = traces.length ? [
            data.samples.length === 1 ? "Operating point" : xLabel(sample),
            ...traces.map(t => name(t) + " = " + format(value(t,sample)) + " " + unitOf(t))
        ].join("   ·   ") : "Choose a probe and click the schematic.";
    }
    function redraw() {
        if (!data) return;
        plot.replaceChildren(); el("traces").replaceChildren();
        traces.forEach((t,i) => {
            const button = document.createElement("button");
            button.textContent = name(t) + " ×"; button.title = "Remove trace";
            button.style.color = colors[i%colors.length];
            button.onclick = () => { traces.splice(i,1); redraw(); };
            el("traces").append(button);
        });
        updateReading();
        const hidePlot = data.samples.length === 1 || !traces.length;
        plot.toggleAttribute("hidden",hidePlot);
        if (hidePlot) return;
        const width = Math.max(280,plot.clientWidth), height = Math.max(120,plot.clientHeight);
        plot.setAttribute("viewBox",`0 0 ${width} ${height}`);
        function svg(tag, attrs, content) {
            const elem = document.createElementNS("http://www.w3.org/2000/svg",tag);
            for(const [k,v] of Object.entries(attrs)) elem.setAttribute(k,v);
            if(content !== undefined) elem.textContent = content;
            plot.append(elem);
        }
        const x = i => 72 + (width-92)*(i-left)/(right-left);
        const label = (pos,y,str,align="start") => svg("text",{x:pos,y,fill:"#aebbbd","font-size":10,"text-anchor":align},str);
        const units = [...new Set(traces.map(unitOf))];
        units.forEach((unit,band) => {
            const group = traces.filter(t=>unitOf(t)===unit);
            let low = Infinity, high = -Infinity;
            for(let i=left;i<=right;i++) for(const t of group) {
                const v=value(t,data.samples[i]); low=Math.min(low,v); high=Math.max(high,v);
            }
            const margin = high===low ? (Math.abs(low)*0.05 || 1) : (high-low)*0.05;
            low-=margin; high+=margin;
            const bandHeight=(height-22)/units.length, top=band*bandHeight+8;
            const y = v => top+(bandHeight-16)*(high-v)/(high-low);
            for(const v of [low,(low+high)/2,high]) {
                svg("line",{x1:70,x2:width-18,y1:y(v),y2:y(v),stroke:"#29343b"});
                label(65,y(v)+3,format(v)+" "+unit,"end");
            }
            for(const t of group) {
                const points=[];
                for(let i=left;i<=right;i++) points.push(x(i)+","+y(value(t,data.samples[i])));
                svg("polyline",{points:points.join(" "),fill:"none",stroke:colors[traces.indexOf(t)%colors.length],"stroke-width":1.6});
            }
        });
        svg("line",{id:"scope-cursor",x1:x(cursor),x2:x(cursor),y1:2,y2:height-18,stroke:"#88959b","stroke-dasharray":"3 4"});
        for(const i of [left,Math.round((left+right)/2),right]) label(x(i),height-3,xLabel(data.samples[i]),i===left?"start":i===right?"end":"middle");
    }
    function indexAt(e) {
        const fraction=(e.clientX-plot.getBoundingClientRect().left-72)/(plot.clientWidth-92);
        return Math.min(right,Math.max(left,Math.round(left+fraction*(right-left))));
    }
    plot.onpointerdown=e=>{anchor=indexAt(e);plot.setPointerCapture(e.pointerId);};
    plot.onpointermove=e=>{
        const line=el("scope-cursor");
        if(!line || !data) return;
        cursor=indexAt(e);
        const x=72+(Math.max(280,plot.clientWidth)-92)*(cursor-left)/(right-left);
        line.setAttribute("x1",x);line.setAttribute("x2",x);
        updateReading();
    };
    plot.onpointerup=e=>{
        if(anchor===null || !data) return;
        const end=indexAt(e);
        if(Math.abs(end-anchor)>1){left=Math.min(anchor,end);right=Math.max(anchor,end);}
        cursor=end;anchor=null;redraw();
    };
    plot.onpointercancel=()=>{anchor=null;};
    el("reset-view").onclick=()=>{if(data){left=0;right=data.samples.length-1;redraw();}};
    new ResizeObserver(()=>redraw()).observe(el("scope"));
    function hint(){first=null;el("hint").textContent=hints[probe.value];}
    probe.onchange=hint;
    function refreshDrive(){
        const selector=el("drive"), previous=selector.selectedOptions[0]?.part;
        selector.replaceChildren();
        for(const part of parts.filter(p=>["VoltageSource","CurrentSource","SignalGenerator"].includes(p.type))){
            const opt=document.createElement("option");opt.textContent=part.name+" #"+(parts.indexOf(part)+1);opt.part=part;selector.append(opt);
            if(part===previous) opt.selected=true;
        }
    }
    el("drive").onfocus=refreshDrive;
    mode.onchange=()=>{
        invalidate();
        for(const field of document.querySelectorAll(".ac-field")) field.hidden=mode.value!=="ac";
        for(const id of ["duration","steps","startup"]){el(id).hidden=el(id).labels[0].hidden=mode.value!=="time";}
        el("ac-display").hidden=mode.value!=="ac";refreshDrive();
    };
    el("ac-display").onchange=redraw;
    el("startup").onchange=el("drive").onchange=invalidate;
    el("start-hz").oninput=el("stop-hz").oninput=invalidate;
    for(const id of ["duration","steps"]) el(id).oninput=invalidate;
    el("run").onclick=()=>{
        invalidate();
        try {
            const transient=mode.value==="time", duration=Number(el("duration").value);
            if(transient && !(duration>0)) throw new Error("Enter a positive simulation duration.");
            if(mode.value==="ac") refreshDrive();
            data=mode.value==="ac" ? sweep(parts,el("drive").selectedOptions[0]?.part,Number(el("start-hz").value),Number(el("stop-hz").value))
                : simulate(parts,transient?duration:0,transient?Number(el("steps").value):1,el("startup").value==="caps");
            traces=traces.filter(t=>t.unit==="A" ? data.net.parts.includes(t.part) : node(t.a)!==undefined && (!t.b || node(t.b)!==undefined));
            for(const t of traces) if(t.unit==="A") t.index=data.net.parts.indexOf(t.part);
            if(!traces.length && parts.includes(exampleCap)) traces.push({unit:"V",a:{part:exampleCap,pin:0}});
            left=0;right=data.samples.length-1;cursor=right;
            probe.value="node";hint();
            el("status").textContent=transient ? data.samples.length+" samples. Drag across the graph to zoom." : mode.value==="ac" ? "Logarithmic sweep with a unit input (1 V or 1 A). Drag to zoom." : "DC operating point solved.";
            redraw();
        } catch(error){el("status").textContent=error.message;}
    };
    return {
        invalidate, probing:()=>probe.value!=="edit",
        pick(body,target){
            if(!data){el("hint").textContent="Run the simulation first.";return;}
            let trace;
            if(probe.value==="current"){
                const index=data.net.parts.indexOf(body);
                if(index<0){el("hint").textContent="Select a resistor, capacitor, diode or source body.";return;}
                trace={unit:"A",part:body,index};
            }else{
                const ref=target ? {part:target.component,pin:target.pin} : body?.type==="Wire" ? {part:body,pin:0} : null;
                if(!ref){el("hint").textContent="Click a wire or a terminal.";return;}
                if(probe.value==="diff" && !first){first=ref;el("hint").textContent=title(ref)+" selected. Click the reference terminal.";return;}
                trace={unit:"V",a:first||ref,b:first?ref:null};
            }
            if(!traces.some(t=>name(t)===name(trace))) traces.push(trace);
            hint();redraw();
        }
    };
}
