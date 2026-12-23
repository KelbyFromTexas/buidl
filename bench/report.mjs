// The numbers behind the /dev page:  node bench/report.mjs [file]
import { summary } from '../genie/metrics.ts';
console.log(JSON.stringify(await summary(process.argv[2]), null, 1));
