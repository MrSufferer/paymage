/* tslint:disable */
/* eslint-disable */

/**
 * Generate a Groth16 proof for the payroll circuit (backward-compatible
 * alias).
 */
export function generate_payroll_proof(pk_bytes: Uint8Array, r1cs_bytes: Uint8Array, circuit_wasm_bytes: Uint8Array, inputs_json: string): string;

/**
 * Generate a Groth16 proof.
 *
 * Circuit-agnostic: accepts any proving key, R1CS, and circom WASM.
 *
 * # Arguments (all from JS, bytes are `Uint8Array`)
 * * `pk_bytes`            — serialized proving key (compressed arkworks
 *   format)
 * * `r1cs_bytes`          — R1CS binary (.r1cs file contents)
 * * `circuit_wasm_bytes`  — circom-compiled witness generator WASM
 * * `inputs_json`         — JSON string of circuit inputs (same shape
 *   circom/snarkjs expect)
 *
 * # Returns
 * JSON string `{ proof_hex, public_inputs_hex }`.
 */
export function generate_proof(pk_bytes: Uint8Array, r1cs_bytes: Uint8Array, circuit_wasm_bytes: Uint8Array, inputs_json: string): string;

/**
 * Version of the prover crate — lets the JS side assert artifact compatibility
 * before kicking off a long proof.
 */
export function version(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly generate_payroll_proof: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly version: (a: number) => void;
    readonly generate_proof: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly __wbg_trap_free: (a: number, b: number) => void;
    readonly trap___wbg_wasmer_trap: () => void;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: WebAssembly.Table;
    readonly __wbindgen_export4: (a: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export5: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
