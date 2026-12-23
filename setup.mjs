import {randomBytes} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
writeFileSync('.env',readFileSync('.env.example','utf8').replaceAll('GENERATE',randomBytes(32).toString('hex')).replace('OWNER_KEY=', 'OWNER_KEY='+randomBytes(32).toString('hex')),{flag:'wx',mode:0o600})
