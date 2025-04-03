import Link from "next/link";

interface AppItemProps {
  title: string;
  description: string;
  icon: React.ElementType;
  href: string;
}

const AppItem = ({ title, description, icon: Icon, href }: AppItemProps) => {
  return (
    <Link href={href}>
      <div className="flex items-center p-4 rounded-lg shadow-md border border-gray-100 hover:shadow-lg transition-all duration-300 hover:border-gray-200 h-full">
        <div className="flex items-center justify-center w-12 h-12 rounded-full bg-blue-50 mr-4 flex-shrink-0">
          <Icon className="w-6 h-6 text-blue-500" />
        </div>
        <div>
          <h3 className="text-lg font-medium mb-1">{title}</h3>
          <p className="text-sm text-gray-500">{description}</p>
        </div>
      </div>
    </Link>
  )
}

export default AppItem;