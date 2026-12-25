/** The one account whose own Claude plan answers it. A plan is for its owner alone, so this is a single wallet account
 *  and never a list; server/app.ts checks the setting when it starts. The login stays on the owner's PC (genie/remote.ts). */
/** Local subscription access is a separate explicit operator decision. Ordinary CLI mode alone is not authorization. */
export const ownPlanLocal = (env: NodeJS.ProcessEnv = process.env): boolean => env.GENIE_SUBSCRIPTION_LOCAL_CLI === '1' && env.GENIE_LOCAL_CLI === '1';
export const onOwnPlan = (user?: string): boolean => !!user && user === process.env.GENIE_SUBSCRIPTION_USER?.trim();
