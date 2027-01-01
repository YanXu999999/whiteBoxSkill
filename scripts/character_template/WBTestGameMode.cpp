// level-whitebox 测试角色的默认游戏模式（跑关测试用）。
#include "WBTestGameMode.h"

#include "WBTestCharacter.h"

AWBTestGameMode::AWBTestGameMode()
{
	DefaultPawnClass = AWBTestCharacter::StaticClass();
}
