/**
 * Every value shown on the workbench is tagged with where it came from.
 *
 *   SIM   ground truth produced by the simulator; it does not exist on live hardware
 *   MEAS  measured directly by a sensor or device (detector bbox, frame timing, bridge RTT)
 *   EST   estimated by a model from measurements (homography floor position, filtered track)
 *   DER   derived deterministically from other values (distances, illuminance, selection)
 *   CFG   configured or calibrated by an operator (geometry, intrinsics, thresholds)
 */
export type Provenance = 'SIM' | 'MEAS' | 'EST' | 'DER' | 'CFG'

export const PROVENANCE_INFO: Record<Provenance, { label: string; description: string }> = {
  SIM: { label: 'Simulated', description: 'Simulator ground truth. Not available on live hardware.' },
  MEAS: { label: 'Measured', description: 'Reported directly by a sensor or device.' },
  EST: { label: 'Estimated', description: 'Model output inferred from measurements.' },
  DER: { label: 'Derived', description: 'Computed deterministically from other values.' },
  CFG: { label: 'Configured', description: 'Set by an operator or by calibration.' },
}
