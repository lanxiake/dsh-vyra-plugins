import { Styles } from '../client/ui/kit.js'
const element = Styles()
const children = element.__el[2]
if (typeof children !== "string") {
  console.error("Styles() did not return a string child; got " + typeof children)
  process.exit(1)
}
process.stdout.write("CSS_START" + children + "CSS_END")