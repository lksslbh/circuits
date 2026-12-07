import { Matrix, Vector } from "./maths.js";
import { convert } from "./solver.js";

export function signal(s, time) {
    const cycles = time * s.frequency + s.phase / 360;
    const phase = cycles - Math.floor(cycles);
    const blend = (a, b, fraction) => a + (b - a) * fraction;
    switch (s.waveform) {
        case "sine": return s.offset + s.amplitude * Math.sin(2 * Math.PI * phase);
        case "saw": return s.offset + s.amplitude * (2 * phase - 1);
        case "triangle": return s.offset + s.amplitude * (1 - 4 * Math.abs(phase - 0.5));
        case "square": return phase < s.dutyCycle / 100 ? s.high : s.low;
        case "step": {
            const t = time - s.delay;
            if (t < 0) return s.initial;
            return t < s.riseTime ? blend(s.initial, s.final, t / s.riseTime) : s.final;
        }
        case "pulse": {
            if (s.period <= 0) throw new Error("Pulse period must be positive.");
            if (time < s.delay) return s.low;
            let t = (time - s.delay) % s.period;
            if (t < s.riseTime) return blend(s.low, s.high, t / s.riseTime);
            t -= s.riseTime;
            if (t < s.width) return s.high;
            t -= s.width;
            return t < s.fallTime ? blend(s.high, s.low, t / s.fallTime) : s.low;
        }
        default: throw new Error("Unknown generator waveform.");
    }
}

const voltage = (v, node) => node < 0 ? 0 : v[node];
const drop = (v, c) => voltage(v, c.a) - voltage(v, c.b);

export function simulate(parts, duration = 0, steps = 1, useInitialVoltages = false) {
    if (!Number.isFinite(duration) || duration < 0 || !Number.isInteger(steps) || steps < 1 || steps > 10000) {
        throw new Error("Use a positive duration and 1–10000 time steps.");
    }
    const net = convert(parts);
    const {nodes, components} = net;
    if (!nodes.some(n => n.fixed) && !components.some(c => c.a === -1)) {
        throw new Error("Add ground or a fixed voltage to reference your circuit.");
    }
    const branches = new Map();
    let size = nodes.length;
    for (const c of components) {
        if (c.type === "VSource") branches.set(c, size++);
    }
    const baseSize = size;
    const initialBranches = new Map();
    if (duration && useInitialVoltages) {
        components.forEach((c,i) => {
            if (c.type === "Capacitor" && c.C > 0) {
                initialBranches.set(c,{index:size++, voltage:net.parts[i].initialVoltage ?? 0});
            }
        });
    }
    const diodes = components.filter(c => c.type === "NonOhmic");
    const samples = [];
    let previous = Array(size).fill(0);
    const count = duration > 0 ? steps : 0;
    const dt = duration / steps;
    for (let k = 0; k <= count; k++) {
        if (k === 1) size = baseSize;
        const time = k * dt;
        const source = c => c.generator ? signal(c.generator, time) : (c.type === "ISource" ? c.I : c.V);
        let guess = previous.slice();
        let solved = false;
        let stabilise = diodes.length > 0;
        for (let iteration = 0; iteration < 120; iteration++) {
            const rows = Array.from({length:size}, () => Array(size).fill(0));
            const rhs = Array(size).fill(0);
            function conductance(a, b, g) {
                if (a >= 0) rows[a][a] += g;
                if (b >= 0) rows[b][b] += g;
                if (a >= 0 && b >= 0) { rows[a][b] -= g; rows[b][a] -= g; }
            }
            function inject(a, b, i) {
                if (a >= 0) rhs[a] -= i;
                if (b >= 0) rhs[b] += i;
            }
            for (const c of components) {
                const {a,b} = c;
                switch (c.type) {
                    case "Resistor": conductance(a,b,1/c.R); break;
                    case "ISource": inject(a,b,source(c)); break;
                    case "Capacitor":
                        if (!k && initialBranches.has(c)) {
                            const {index,voltage} = initialBranches.get(c);
                            rows[a][index]++; rows[b][index]--;
                            rows[index][a]++; rows[index][b]--;
                            rhs[index]=voltage;
                        } else if (k) {
                            conductance(a,b,c.C/dt);
                            inject(a,b,-c.C/dt * drop(previous,c));
                        }
                        break;
                    case "NonOhmic": {
                        const v = drop(guess,c);
                        // A temporary slope on the first iteration starts current-driven diodes.
                        const g = c.g(v) + (stabilise ? 1e-8 : 0);
                        conductance(a,b,g);
                        inject(a,b,c.I(v)-g*v);
                        break;
                    }
                    case "VSource": {
                        const j = branches.get(c);
                        // I is positive from a to b. The drawn + terminal is b.
                        if (a >= 0) { rows[a][j]++; rows[j][a]--; }
                        rows[b][j]--; rows[j][b]++;
                        rhs[j] = source(c);
                        break;
                    }
                }
            }
            nodes.forEach((node,i) => {
                if (node.fixed) { rows[i].fill(0); rows[i][i] = 1; rhs[i] = node.V; }
            });
            let next;
            try { next = Matrix.solve(new Matrix(rows), new Vector(...rhs)).values; }
            catch { throw new Error("No unique solution. Check floating nodes, capacitor-only DC paths and conflicting ideal sources."); }
            if (!next.every(Number.isFinite)) throw new Error("Non-finite result. Check component and source values.");
            let fraction = 1;
            let converged = true;
            for (const c of diodes) {
                const old = drop(guess,c), v = drop(next,c);
                const delta = v-old;
                const error = Math.abs(c.I(v) - c.I(old) - c.g(old)*delta);
                if (error > 1e-12 + 1e-8*Math.abs(c.I(v))) {
                    converged = false;
                    fraction = Math.min(fraction, 0.12 / Math.abs(delta));
                }
            }
            if (converged) {
                guess = next;
                if (stabilise) { stabilise = false; continue; }
                solved = true;
                break;
            }
            guess = next.map((v,i) => guess[i] + fraction*(v-guess[i]));
        }
        if (!solved) throw new Error(`Diode iteration did not converge at ${time} s.`);
        const currents = components.map(c => {
            const v = drop(guess,c);
            switch (c.type) {
                case "VSource": return guess[branches.get(c)];
                case "ISource": return source(c);
                case "NonOhmic": return c.I(v);
                case "Resistor": return v/c.R;
                case "Capacitor": return k ? c.C*(v-drop(previous,c))/dt : (guess[initialBranches.get(c)?.index] ?? 0);
            }
        });
        samples.push({time, volts:guess.slice(0,nodes.length), currents});
        previous = guess;
    }
    return {net, samples};
}

// Linearise each diode at its bias point. A complex system (G + jB)v = i
// is equivalent to two real systems coupled by the susceptance matrix B.
export function sweep(parts, drive, start, stop, points = 161) {
    if (!(start > 0 && stop > start && Number.isFinite(stop))) throw new Error("Use positive, increasing sweep frequencies.");
    const net = convert(parts);
    const bias = net.components.some(c => c.type === "NonOhmic") ? simulate(parts).samples[0] : null;
    const {nodes, components} = net;
    if (!net.parts.includes(drive)) throw new Error("Select a voltage source, current source or generator as the AC input.");
    const branches = new Map();
    let n = nodes.length;
    for (const c of components) if (c.type === "VSource") branches.set(c,n++);
    const samples = [];
    for (let k=0; k<points; k++) {
        const frequency = start*(stop/start)**(k/(points-1));
        const rows = Array.from({length:2*n},()=>Array(2*n).fill(0));
        const rhs = Array(2*n).fill(0);
        function stamp(r,c,g,b=0) {
            if (r<0 || c<0) return;
            rows[r][c]+=g; rows[r+n][c+n]+=g;
            rows[r][c+n]-=b; rows[r+n][c]+=b;
        }
        const admittance = components.map((c,i) => {
            const {a,b} = c, excitation = Number(net.parts[i]===drive);
            if (c.type==="VSource") {
                const j=branches.get(c);
                stamp(a,j,1); stamp(b,j,-1); stamp(j,a,-1); stamp(j,b,1);
                rhs[j]=excitation;
            } else if(c.type==="ISource") {
                rhs[a]-=excitation; rhs[b]+=excitation;
            } else {
                const g = c.type==="Resistor" ? 1/c.R : c.type==="NonOhmic" ? c.g(drop(bias.volts,c)) : 0;
                const susceptance = c.type==="Capacitor" ? 2*Math.PI*frequency*c.C : 0;
                stamp(a,a,g,susceptance); stamp(b,b,g,susceptance);
                stamp(a,b,-g,-susceptance); stamp(b,a,-g,-susceptance);
                return [g,susceptance];
            }
        });
        nodes.forEach((node,i)=>{
            if(node.fixed) for(const row of [i,i+n]){rows[row].fill(0);rows[row][row]=1;rhs[row]=0;}
        });
        const v=Matrix.solve(new Matrix(rows),new Vector(...rhs)).values;
        const re=v.slice(0,n), im=v.slice(n);
        const currents=[], currentsIm=[];
        components.forEach((c,i)=>{
            if(c.type==="VSource"){currents.push(re[branches.get(c)]);currentsIm.push(im[branches.get(c)]);}
            else if(c.type==="ISource"){currents.push(Number(net.parts[i]===drive));currentsIm.push(0);}
            else {
                const [g,b]=admittance[i], vr=drop(re,c), vi=drop(im,c);
                currents.push(g*vr-b*vi); currentsIm.push(g*vi+b*vr);
            }
        });
        if(![...v,...currents,...currentsIm].every(Number.isFinite)) throw new Error("Non-finite AC result. Check source and component values.");
        samples.push({frequency,volts:re,voltsIm:im,currents,currentsIm});
    }
    return {net,samples};
}
