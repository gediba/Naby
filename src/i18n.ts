import {createContext, useContext} from 'react';
import lt from './locales/lt.json';
import en from './locales/en.json';

export const messages = {lt, en} satisfies Record<'lt' | 'en', typeof lt & typeof en>;
export type Language = keyof typeof messages;
export const LanguageContext = createContext<Language>('lt');

// Keep the stored name intact for automatic serial binding and deletion checks.
export function kilnLabel(name:string,profiles:readonly {name:string}[],kiln:string){
  const translated=kiln+' 1';
  return name==='Krosnis 1'&&!profiles.some(p=>p.name.toLowerCase()===translated.toLowerCase())?translated:name;
}

export function localError(error:unknown,labels:typeof lt.native){
  const text=error instanceof Error?error.message:String(error);
  const match=/^ntvibe:([a-zA-Z]+)(?: (.*))?$/s.exec(text);
  if(!match||!Object.hasOwn(labels,match[1]))return text;
  return labels[match[1] as keyof typeof labels]+(match[2]?' '+match[2]:'');
}

export function useMessages() {
  return messages[useContext(LanguageContext)];
}
