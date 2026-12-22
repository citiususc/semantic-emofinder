import { cloneElement, ReactElement, useId } from 'react';

export default function FormField({ label, children, className = 'filter-field' }: {
  label: string;
  children: ReactElement<{ id?: string }>;
  className?: string;
}) {
  const id = useId();
  return <div className={className}>
    <label htmlFor={id}>{label}</label>
    {cloneElement(children, { id })}
  </div>;
}
