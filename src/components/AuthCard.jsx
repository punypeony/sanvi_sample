export function AuthCard({ children, className = '' }) {
  return <section className={`auth-card ${className}`.trim()}>{children}</section>;
}

export function SurfaceCard({ children, className = '', ...props }) {
  return <section className={`surface-card ${className}`.trim()} {...props}>{children}</section>;
}
