import { Loader2 } from "lucide-react";
import styles from "./Spinner.module.css";

/** Small inline busy indicator for buttons. Lists use Skeleton instead. */
export function Spinner({ size = 20 }: { size?: number }) {
  return <Loader2 className={styles.spin} size={size} strokeWidth={1.75} aria-hidden="true" />;
}
