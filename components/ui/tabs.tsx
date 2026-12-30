'use client';

import React, { createContext, useContext, useState } from 'react';

interface TabsContextType {
  value: string;
  id: string;
  onValueChange: (value: string) => void;
}

const TabsContext = createContext<TabsContextType | undefined>(undefined);

export function Tabs({ 
  defaultValue, 
  value, 
  onValueChange, 
  className = '', 
  children 
}: { 
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const id = React.useId();
  const [localValue, setLocalValue] = useState(defaultValue || '');
  
  const activeValue = value !== undefined ? value : localValue;
  const handleValueChange = onValueChange || setLocalValue;

  return (
    <TabsContext.Provider value={{ id, value: activeValue, onValueChange: handleValueChange }}>
      <div className={`w-full ${className}`}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export function TabsList({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return (
    <div role="tablist" aria-label="Seções" onKeyDown={event => {
      const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:enabled'));
      const current = tabs.indexOf(event.target as HTMLButtonElement);
      if (current < 0) return;
      const next = ({ Home: 0, End: tabs.length - 1, ArrowLeft: (current + tabs.length - 1) % tabs.length,
        ArrowRight: (current + 1) % tabs.length } as Record<string, number>)[event.key];
      if (typeof next !== 'number') return;
      event.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    }} className={`nv-tabs-list flex items-center gap-1 border-b border-border mb-6 overflow-x-auto ${className}`}>
      {children}
    </div>
  );
}

export function TabsTrigger({ value, className = '', children }: { value: string; className?: string; children: React.ReactNode }) {
  const context = useContext(TabsContext);
  if (!context) throw new Error('TabsTrigger must be used within Tabs');

  const isActive = context.value === value;

  return (
    <button type="button" role="tab" aria-selected={isActive} tabIndex={isActive ? 0 : -1}
      id={`${context.id}-tab-${value}`}
      aria-controls={isActive ? `${context.id}-panel-${value}` : undefined}
      onClick={() => context.onValueChange(value)}
      className={`nv-tab-trigger px-4 py-2 text-sm font-medium border-b-2 transition-all duration-200 whitespace-nowrap ${
        isActive 
          ? 'border-primary text-primary' 
          : 'border-transparent text-muted-foreground hover:text-foreground hover:border-border'
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function TabsContent({ value, className = '', children }: { value: string; className?: string; children: React.ReactNode }) {
  const context = useContext(TabsContext);
  if (!context) throw new Error('TabsContent must be used within Tabs');

  if (context.value !== value) return null;

  return (
    <div role="tabpanel" id={`${context.id}-panel-${value}`} tabIndex={0} aria-labelledby={`${context.id}-tab-${value}`} className={`w-full animate-in fade-in duration-200 ${className}`}>
      {children}
    </div>
  );
}

export default Tabs;
