export interface DoctorCheck {
    name: string;
    ok: boolean;
    /** What was found, one short line. */
    detail: string;
    /** What to do about it. Present only when ok is false. */
    fix?: string;
}
export interface DoctorResult {
    ok: boolean;
    checks: DoctorCheck[];
}
export interface DoctorOptions {
    /** Folder that reports are written under. Default process.cwd(). */
    baseDir?: string;
    /** Browser launch limit in ms. Default 10000. */
    browserTimeoutMs?: number;
}
/** Read the package.json of this tool. Returns {} when it cannot be read. */
export declare function readOwnPackage(): {
    version?: string;
    dependencies?: Record<string, string>;
};
/** Run every check. Never throws: a failing check is reported, not raised. */
export declare function runDoctor(opts?: DoctorOptions): Promise<DoctorResult>;
/** Plain text for the terminal. */
export declare function formatDoctor(r: DoctorResult): string;
