import { studyTrackHash } from '../flows';

export const backendTabId = 'study-backend';
export const backendHash = `#${backendTabId}`;
export const roadmapHash = `${backendHash}/roadmap`;

export function isBackendStudyHash(hash: string) {
  return hash === backendHash || hash.startsWith(`${backendHash}/`);
}

export const backendLinksByFlow: Record<string, Record<number, { id: string; title: string }>> = {
  systems: {
    0: { id: 'persistence', title: 'JPA, Hibernate & PostgreSQL' },
    1: { id: 'persistence', title: 'Truy vấn và tổng hợp với JPA' },
    2: { id: 'web', title: 'DTO & validation' },
    3: { id: 'transactions', title: 'Transaction & AOP Proxy' },
    4: { id: 'security', title: 'Spring Security' },
  },
  auth: {
    0: { id: 'tokens', title: 'Vòng đời Access và Refresh Token' },
    3: { id: 'security', title: 'Spring Security' },
    4: { id: 'web', title: 'Spring MVC & xác thực' },
  },
  energy: {
    0: { id: 'integration', title: 'Spring Events & MQTT' },
    1: { id: 'persistence', title: 'Truy vấn và tổng hợp với JPA' },
  },
  dashboard: {
    1: { id: 'persistence', title: 'Truy vấn theo lô và N+1' },
    2: { id: 'web', title: 'Spring MVC, DTO & validation' },
  },
};

export function flowHashForLesson(flowId: string, lessonId: string) {
  const match = Object.entries(backendLinksByFlow[flowId] ?? {}).find(([, lesson]) => lesson.id === lessonId);
  return studyTrackHash(flowId, 'backend', match ? Number(match[0]) : 0);
}
