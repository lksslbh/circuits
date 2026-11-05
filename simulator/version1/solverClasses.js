export class Node {
    constructor(v, fixed) {
        this.V = v;
        this.fixed = fixed;
        this.I = 0;
    }

    get type() {
        return "Node";
    }
}

export class Resistor {
    constructor(a, b, r) {
        this.a = a;
        this.b = b;
        this.R = r;
        this.I = 0;
    }

    get type() {
        return "Resistor";
    }
}

export class NonOhmicResistor {
    constructor(a, b, fx, dfx) {
        this.a = a;
        this.b = b;
        this.fx = fx;
        this.dfx = dfx;
    }

    get type() {
        return "NonOhmic";
    }

    I(V) {
        return this.fx(V);
    }

    g(V) {
        return this.dfx(V);
    }
}

export class VSource {
    constructor(a, b, V) {
        this.a = a;
        this.b = b;
        this.V = V;
        this.I = 0;
    }

    get type() {
        return "VSource";
    }
}

export class ISource {
    constructor(a, b, I) {
        this.a = a;
        this.b = b;
        this.I = I;
    }

    get type() {
        return "ISource";
    }
}

export class Capacitor {
    constructor(a, b, C) {
        this.a = a;
        this.b = b;
        this.C = C;
        this.V = 0;
    }

    get type() {
        return "Capacitor";
    }
}
