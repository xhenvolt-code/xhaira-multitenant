import GuideView from '@/components/docs/GuideView';
import { GUIDE_CHECKED_ON, organizationGuide } from '@/content/guide/organization';
import { knownIssues, troubleshooting } from '@/content/guide/issues';

export const metadata = { title: 'Xhaira User Guide' };

export default function DocsPage() {
  return (
    <GuideView title="Xhaira User Guide" intro="How to do everyday work in Xhaira, what permission each task needs, and what to do when something goes wrong."
      checkedOn={GUIDE_CHECKED_ON} guide={organizationGuide} issues={knownIssues} troubleshooting={troubleshooting} />
  );
}
