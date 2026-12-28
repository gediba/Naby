import {buildSync} from 'esbuild';

// Load the same ordered CSS imports as the app, using system fonts in headless tests.
const bundle=buildSync({entryPoints:['src/style.css'],bundle:true,write:false,external:['@fontsource-variable/*']});
export const styles=bundle.outputFiles[0].text.replace(/^@import.*$/gm,'');
