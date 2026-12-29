/** Machines that test for GitHub are shared and slow. There a wait may take longer before it counts as a failure. */
export const patient = (ms) => ms * (process.env.CI ? 3 : 1)
