import { Card, CardContent } from '@/components/ui/card';
import { CircleExclamationPoint } from 'lucide-react';
import { useLocale } from '@/hooks/use-locale';

export default function NotFound() {
  const { t } = useLocale();
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-gray-50">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex mb-4 gap-2">
            <CircleExclamationPoint className="h-8 w-8 text-red-500" />
            <h1 className="text-2xl font-bold text-gray-900">
              {t('notFound.title')}
            </h1>
          </div>

          <p className="mt-4 text-sm text-gray-600">
            {t('notFound.body')}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
