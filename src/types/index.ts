export interface DbField {
  name: string;
  type: string;
  isPK?: boolean;
  isFK?: boolean;
  fkTarget?: string;
  onDelete?: 'CASCADE' | 'SET NULL' | 'RESTRICT';
  isUnique?: boolean;
  isNullable?: boolean;
  defaultValue?: string;
  description: string;
  whyArchitecture?: string;
  personalNote?: string;
}

export interface DbTable {
  name: string;
  vietnameseName: string;
  clusterId: string;
  description: string;
  defenseGrillTip?: string;
  fields: DbField[];
  personalNote?: string;
}

export interface DbCluster {
  id: string;
  name: string;
  vietnameseName: string;
  description: string;
  tableCount: number;
}

export interface DocTab {
  id: string;
  title: string;
  icon?: string;
  subtitle?: string;
  viewType?: 'databaseDesign' | 'erd' | 'tables' | 'sqlVsNosql' | 'esp32Hardware' | 'esp32Mqtt' | 'firmwareFileMap' | 'deviceShadow' | 'offlineStorage' | 'ringBufferSync' | 'ruleEngine' | 'flywayMigration' | 'techStack' | 'mqtt' | 'flows' | 'viva' | 'liveFix' | 'custom' | 'studyFlow' | 'backendHandbook';
  content?: string;
  isBuiltIn?: boolean;
  isExpanded?: boolean;
  parentId?: string | null;
  children?: DocTab[];
  updatedAt?: string;
}

export interface CustomPage {
  id: string;
  title: string;
  category: string;
  icon?: string;
  content: string;
  updatedAt: string;
}
