import { createLogin } from "../src/access.js";

// Read through stdin, so the password never appears in the process arguments.
let password = "";
for await (const chunk of process.stdin) password += chunk;
console.log(JSON.stringify(await createLogin(password.trim(), process.argv[2])));
